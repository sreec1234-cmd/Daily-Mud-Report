'use strict';
/* global S1, can, $, $$, esc, blank, toast, call, go, main, s1view, loadUnits, uu, ul, dv, dn, cv, uh, pill, kpi, opt, issuesList,
   fields, readFields, openModal, dataTable, openImport, downloadTemplate, importHistoryHtml, bindImportHistory, Units, BHA,
   bhaSchematicSvg, exportSchematicPng, exportSchematicPdf, SCHEMATIC_VIEWS, fmtQ, TYPE_COLORS, setWell, OOC, wellSchematicPanel */
// Stage 2: Casing Master, Drill String Master, BHA configurations and the daily report sections
// 2.1 well information · 2.2 cased hole · 2.3 open hole · 2.4 bit · 2.5 drill string · 2.6 BHA import ·
// 2.7 BHA visualization · 2.8 drilling parameters · 2.9 time distribution.

// ---------- master lists (casing, drill string) ----------
const CASING_FIELDS = [
  { k: 'description', label: 'Description', req: true, cls: 'wide' }, { k: 'od_mm', label: 'OD', type: 'number', q: 'length', req: true },
  { k: 'weight_kgm', label: 'Weight', type: 'number', q: 'linear_weight' }, { k: 'id_mm', label: 'ID', type: 'number', q: 'length' },
  { k: 'wall_mm', label: 'Wall thickness', type: 'number', q: 'length' }, { k: 'drift_mm', label: 'Drift', type: 'number', q: 'length' },
  { k: 'grade', label: 'Grade' }, { k: 'connection', label: 'Connection' },
];
const DS_FIELDS = () => [
  { k: 'component_type', label: 'Component type', type: 'select', options: BHA.TYPES }, { k: 'description', label: 'Component description', req: true, cls: 'wide' },
  { k: 'od_mm', label: 'OD', type: 'number', q: 'length' }, { k: 'id_mm', label: 'ID', type: 'number', q: 'length' },
  { k: 'weight_kgm', label: 'Weight', type: 'number', q: 'linear_weight' }, { k: 'tj_od_mm', label: 'Tool joint OD', type: 'number', q: 'length' },
  { k: 'tj_id_mm', label: 'Tool joint ID', type: 'number', q: 'length' }, { k: 'length_m', label: 'Component length', type: 'number', q: 'depth' },
  { k: 'connection', label: 'Connection' }, { k: 'manufacturer', label: 'Manufacturer' },
  { k: 'category', label: 'Category', type: 'select', options: ['Tubular', 'Downhole tool'] },
  { k: 'capacity_m3m', label: 'Capacity (blank: from ID)', type: 'number', q: 'pipe_capacity' }, { k: 'displacement_m3m', label: 'Displacement (blank: from OD, ID)', type: 'number', q: 'pipe_capacity' },
  { k: 'notes', label: 'Notes', cls: 'full' },
];

async function masterScreen(cfg, o = {}) {
  await loadUnits(S1.wellId);
  const tab = o.tab || 'list';
  const reopen = (x = {}) => window.S1VIEWS[cfg.view]({ ...o, ...x });
  const cat = cfg.categories ? (o.category ?? cfg.categories[0][0]) : '';
  const list = await call(cfg.list, { search: o.search || '', type: o.type || '', category: cat, includeInactive: !!o.inactive });
  main.innerHTML = `<div class="page-head"><div><div class="crumb">Stage 2 · Master data</div><h1>${esc(cfg.title)}</h1></div><span class="spacer"></span>
      <button class="btn" id="tpl">Download template</button>${can('edit') ? `${cfg.extraButtons || ''}<button class="btn" id="imp">Import from Excel</button><button class="btn primary" id="newM">+ ${esc(cfg.newLabel)}</button>` : ''}</div>
    <div class="toolbar"><div class="tabs" style="margin:0;border:0"><button data-tab="list" class="${tab === 'list' ? 'on' : ''}">${esc(cfg.title)}</button><button data-tab="hist" class="${tab === 'hist' ? 'on' : ''}">Import history</button></div></div>
    <div id="tabBody" class="panel" style="padding:0"></div>`;
  $$('[data-tab]').forEach((b) => { b.onclick = () => reopen({ tab: b.dataset.tab }); });
  $('#tpl').onclick = () => downloadTemplate(cfg.module, null);
  if ($('#imp')) $('#imp').onclick = () => openImport(cfg.module, { title: `Import ${cfg.title}`, onDone: () => reopen({ tab: 'list' }) });
  const edit = (row) => openModal({
    title: row.id ? row.description : cfg.newLabel, size: 'medium',
    body: `<div class="formrow" id="mf">${fields(cfg.fields(), row)}</div>${row.used ? `<p class="hint">Used ${row.used} time${row.used === 1 ? '' : 's'}.</p>` : ''}`,
    buttons: [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: async (m) => { await call(cfg.save, { ...readFields($('#mf', m.body)), id: row.id || null, row_version: row.row_version, status: row.status || 'Active' }); toast('Saved'); reopen(); } }],
  });
  if ($('#newM')) $('#newM').onclick = () => edit({});
  if (cfg.bindExtra) cfg.bindExtra(reopen);
  const body = $('#tabBody');
  if (tab === 'hist') { body.style.padding = '12px'; body.innerHTML = await importHistoryHtml(cfg.module, null); bindImportHistory(body, cfg.module, () => reopen()); return; }
  body.innerHTML = `${cfg.categories ? `<div class="toolbar" style="padding:10px 12px 0"><div class="seg" id="mcat">${cfg.categories.map(([v, l]) => `<button type="button" data-cat="${esc(v)}" class="btn sm ${v === cat ? 'primary' : ''}">${esc(l)}</button>`).join('')}</div>${cfg.note ? `<span class="muted small">${cfg.note(cat)}</span>` : ''}</div>` : ''}<div class="toolbar" style="padding:10px 12px 0"><input id="mq" placeholder="${esc(cfg.searchHint)}" value="${esc(o.search || '')}" style="max-width:300px">
      ${cfg.typeFilter ? `<select id="mt" style="width:auto">${opt(BHA.TYPES, o.type || '', { blankLabel: 'All types' })}</select>` : ''}
      <label style="display:flex;gap:6px;align-items:center;font-size:12.5px"><input type="checkbox" id="minc" style="width:auto" ${o.inactive ? 'checked' : ''}> Show inactive</label>
      <span class="spacer"></span><span class="muted">${list.length} shown</span></div>
    <div class="scroll" style="max-height:640px;border:0;margin-top:8px">${dataTable(cfg.columns(), list, {
    empty: typeof cfg.empty === 'function' ? cfg.empty(cat) : cfg.empty, cls: 'data compact', rowAttr: (r) => `class="clickable ${r.status === 'Inactive' ? 'inactive' : ''}" data-row="${r.id}"`,
    tools: can('edit') ? (r) => `<button class="btn sm" data-st="${r.id}">${r.status === 'Active' ? 'Deactivate' : 'Activate'}</button>` : null })}</div>`;
  let t;
  $('#mq').oninput = () => { clearTimeout(t); t = setTimeout(async () => { await reopen({ search: $('#mq').value }); const q = $('#mq'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 300); };
  if ($('#mt')) $('#mt').onchange = () => reopen({ type: $('#mt').value });
  $$('[data-cat]', body).forEach((b) => { b.onclick = () => reopen({ category: b.dataset.cat, type: '' }); });
  $('#minc').onchange = () => reopen({ inactive: $('#minc').checked });
  $$('[data-st]', body).forEach((b) => { b.onclick = async (ev) => { ev.stopPropagation(); const r = list.find((x) => x.id === Number(b.dataset.st)); await call(cfg.status, r.id, r.status === 'Active' ? 'Inactive' : 'Active'); reopen(); }; });
  $$('tr[data-row]', body).forEach((tr) => tr.addEventListener('click', (ev) => { if (ev.target.closest('button') || !can('edit')) return; edit(list.find((x) => x.id === Number(tr.dataset.row))); }));
}

s1view('s2-casing', (o) => masterScreen({
  view: 's2-casing', title: 'Casing Master', newLabel: 'New casing', module: 'casing', list: 'listCasingMaster', save: 'saveCasingMaster', status: 'setCasingStatus',
  searchHint: 'Search size, weight, grade, connection', fields: () => CASING_FIELDS, empty: 'No casing yet. Import your casing list, add casing by hand, or add the API 5CT standard sizes.',
  extraButtons: '<button class="btn" id="tubdb" title="Casing with collapse, burst and joint strength from the tubular database">Load tubular database</button><button class="btn" id="api">Add API 5CT standard sizes</button>',
  bindExtra: (reopen) => {
    if ($('#api')) $('#api').onclick = async () => { const n = await call('addApiCasingSizes'); toast(n ? `${n} API casing sizes added` : 'All API sizes are already in the list'); reopen(); };
    if ($('#tubdb')) $('#tubdb').onclick = () => loadTubulars(reopen);
  },
  columns: () => [
    { k: 'description', label: 'Description', fmt: (r) => `<b>${esc(r.description)}</b>` }, { k: 'od_mm', label: 'OD', q: 'length', d: 3 },
    { k: 'weight_kgm', label: 'Weight', q: 'linear_weight', d: 1 }, { k: 'id_mm', label: 'ID', q: 'length', d: 3 }, { k: 'wall_mm', label: 'Wall', q: 'length', d: 3 },
    { k: 'drift_mm', label: 'Drift', q: 'length', d: 3 }, { k: 'grade', label: 'Grade' }, { k: 'collapse_kpa', label: 'Collapse', q: 'pressure', d: 0 }, { k: 'burst_kpa', label: 'Burst', q: 'pressure', d: 0 },
    { k: 'body_yield_kn', label: 'Body yield', q: 'force', d: 0 }, { k: 'joint', label: 'Joint strength', fmt: (r) => jointText(r) }, { k: 'capacity_m3m', label: 'Capacity', q: 'pipe_capacity' },
    { k: 'connection', label: 'Connection' }, { k: 'source', label: 'Source' }, { k: 'used', label: 'Used', num: true }, { k: 'status', label: 'Status', fmt: (r) => pill(r.status) },
  ],
}, o), 's2-casing');

// Casing joint strength by connection (src/stage2/tubulars.js keeps it as JSON in kN).
function jointText(r) {
  if (!r.joint_json) return '';
  let j; try { j = JSON.parse(r.joint_json); } catch { return ''; }
  return esc(Object.entries(j.joint_strength_kn || {}).map(([c, v]) => `${c} ${dv(v, 'force', 0)}`).join(' · '));
}
// Loads the tubular database (casing, drill pipe, HWDP, drill collars) into the masters; rows already there keep their values.
async function loadTubulars(reopen) {
  const info = await call('tubularDatabaseInfo');
  if (!window.confirm(`Load the tubular database?\n\n${info.casing} casing rows (with collapse, burst, body yield and joint strength) go into the Casing Master; ${info.drill_pipe} drill pipe, ${info.hwdp} HWDP and ${info.drill_collars} drill collar sizes go into the Drill String Master.\n\nRows already in the lists keep their values; only empty fields are filled.`)) return;
  const r = await call('loadTubularDatabase');
  toast(`Tubular database: ${r.casing_added} casing and ${r.pipe_added} pipe / collar rows added${r.casing_filled + r.pipe_filled ? `, ${r.casing_filled + r.pipe_filled} completed` : ''}`);
  reopen();
}

s1view('s2-drillstring', (o) => masterScreen({
  view: 's2-drillstring', title: 'Drill String Master', newLabel: 'New component', module: 'drillstring', list: 'listDrillStringMaster', save: 'saveDrillStringMaster', status: 'setDrillStringStatus',
  searchHint: 'Search description, type, maker, connection', fields: DS_FIELDS, typeFilter: true,
  categories: [['', 'All'], ['Tubular', 'Tubulars (drill pipe, HWDP, drill collars)'], ['Downhole tool', 'Downhole tools']],
  note: (cat) => (cat === 'Downhole tool' ? 'Standard tools with typical ID, length and connection: open a tool to put in your vendor\'s figures.'
    : cat === 'Tubular' ? 'Sizes, weights, ID, capacity and displacement from the tubular database.' : ''),
  empty: (cat) => (cat === 'Downhole tool' ? 'No downhole tools. Load the standard downhole tools, import your list, or add tools by hand.'
    : cat === 'Tubular' ? 'No tubulars. Load the tubular database, import your list, or add pipe by hand.' : 'No components yet. Import your drill string list or add components by hand.'),
  extraButtons: '<button class="btn" id="tubdb" title="Drill pipe, HWDP and drill collars from the tubular database (and the casing into the Casing Master)">Load tubular database</button><button class="btn" id="dhtools" title="Motor, MWD, LWD, RSS, jar, accelerator, stabilizers, reamers, subs, UBHO subs, NMDC, pony collar, under-reamer, whipstocks and mills">Load standard downhole tools</button>',
  bindExtra: (reopen) => {
    if ($('#tubdb')) $('#tubdb').onclick = () => loadTubulars(reopen);
    if ($('#dhtools')) $('#dhtools').onclick = async () => {
      if (!window.confirm('Load the standard downhole tools?\n\nTools that are already in the list keep their values; only empty fields are filled.')) return;
      const r = await call('loadDownholeTools');
      toast(r.added || r.filled ? `${r.added} downhole tools added${r.filled ? `, ${r.filled} completed` : ''}` : 'All standard downhole tools are already in the list');
      reopen({ category: 'Downhole tool' });
    };
  },
  columns: () => [
    { k: 'component_type', label: 'Type', fmt: (r) => `<span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${TYPE_COLORS[r.component_type] || '#bbb'};margin-right:6px"></span>${esc(r.component_type)}` },
    { k: 'description', label: 'Component description', fmt: (r) => `<b>${esc(r.description)}</b>${r.notes ? `<div class="muted small" style="max-width:320px;white-space:normal">${esc(r.notes)}</div>` : ''}` },
    { k: 'od_mm', label: 'OD', q: 'length', d: 3 }, { k: 'id_mm', label: 'ID', q: 'length', d: 3 },
    { k: 'weight_kgm', label: 'Weight', q: 'linear_weight', d: 1 }, { k: 'tj_od_mm', label: 'TJ OD', q: 'length', d: 3 }, { k: 'tj_id_mm', label: 'TJ ID', q: 'length', d: 3 },
    { k: 'length_m', label: 'Length', q: 'depth', d: 2 }, { k: 'capacity_m3m', label: 'Capacity', q: 'pipe_capacity' }, { k: 'displacement_m3m', label: 'Displacement', q: 'pipe_capacity' },
    { k: 'connection', label: 'Connection' }, { k: 'source', label: 'Source', fmt: (r) => `<span class="small">${esc(r.source || 'Own')}</span>` },
    { k: 'used', label: 'Used', num: true }, { k: 'status', label: 'Status', fmt: (r) => pill(r.status) },
  ],
}, o), 's2-drillstring');

// ---------- BHA editor and schematic ----------
const COMP_COLS = [
  ['component_type', 'Type', 'type'], ['description', 'Description', 'text'], ['serial_no', 'Serial no.', 'text'],
  ['od_mm', 'OD', 'length'], ['id_mm', 'ID', 'length'], ['tj_od_mm', 'TJ OD', 'length'], ['tj_id_mm', 'TJ ID', 'length'],
  ['weight_kgm', 'Weight', 'linear_weight'], ['length_m', 'Length', 'depth'], ['fill_to_surface', 'To surface', 'check'],
];
// "Add from the database": choose the group (drill pipe, HWDP, drill collar, downhole tools); the list then shows only
// the Drill String Master entries of that group (downhole tools can be narrowed to one tool type).
// Stabilizers, crossovers, drilling jars (and accelerators), subs (with shock and float subs), whipstocks, milling
// assemblies / mills and UBHO subs have groups of their own; "Other downhole tools" are the rest (motor, MWD, LWD, RSS, reamers, NMDC, pony collars …).
const DB_GROUPS = [['Drill pipe', 'Drill pipe'], ['HWDP', 'HWDP'], ['Drill collar', 'Drill collar'], ['Stabilizer', 'Stabilizers'], ['Crossover', 'Crossovers'], ['Jar', 'Drilling jars'],
  ['Sub', 'Subs / shock subs'], ['Whipstock', 'Whipstocks'], ['Mill', 'Milling assemblies / mills'], ['UBHO sub', 'UBHO subs'], ['tools', 'Other downhole tools']];
const GROUP_TYPES = { Stabilizer: ['Stabilizer'], Crossover: ['Crossover'], Jar: ['Jar', 'Accelerator'], Sub: ['Sub', 'Shock sub', 'Float sub'], Whipstock: ['Whipstock'], Mill: ['Mill'], 'UBHO sub': ['UBHO sub'] };
const OWN_GROUP = new Set(['Drill pipe', 'HWDP', 'Drill collar', ...Object.values(GROUP_TYPES).flat()]);
const inGroup = (m, g) => (g === 'tools' ? !OWN_GROUP.has(m.component_type) : GROUP_TYPES[g] ? GROUP_TYPES[g].includes(m.component_type) : m.component_type === g);
function addFromDbHtml(master, p) {
  const tools = [...new Set(master.filter((m) => inGroup(m, 'tools')).map((m) => m.component_type))];
  const items = p.group ? master.filter((m) => inGroup(m, p.group) && (p.group !== 'tools' || !p.tool || m.component_type === p.tool)) : [];
  const types = [...new Set(items.map((m) => m.component_type))];
  const label = (m) => `${m.description}${m.od_mm ? ` · OD ${dv(m.od_mm, 'length', 3)}` : ''}${m.id_mm ? ` · ID ${dv(m.id_mm, 'length', 3)}` : ''}${m.weight_kgm ? ` · ${dv(m.weight_kgm, 'linear_weight', 1)} ${ul('linear_weight')}` : ''}${m.connection ? ` · ${m.connection}` : ''}`;
  const grouped = (p.group === 'tools' && !p.tool) || (GROUP_TYPES[p.group] && types.length > 1)
    ? (p.group === 'tools' ? tools : types).map((t) => `<optgroup label="${esc(t)}">${items.filter((m) => m.component_type === t).map((m) => `<option value="${m.id}" ${String(m.id) === String(p.id) ? 'selected' : ''}>${esc(label(m))}</option>`).join('')}</optgroup>`).join('')
    : items.map((m) => `<option value="${m.id}" ${String(m.id) === String(p.id) ? 'selected' : ''}>${esc(label(m))}</option>`).join('');
  return `<div class="panel" id="addDb" style="margin-top:10px;padding:10px 12px;background:var(--bg-soft, #f6f8f8)">
    <div style="font-weight:600;margin-bottom:6px">Add from the database</div>
    <div class="toolbar" style="flex-wrap:wrap;gap:8px;margin:0">
      <select id="adGroup" style="width:auto"><option value="">Component…</option>${DB_GROUPS.map(([v, l]) => `<option value="${v}" ${v === p.group ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      ${p.group === 'tools' ? `<select id="adTool" style="width:auto"><option value="">All tools</option>${tools.map((t) => `<option ${t === p.tool ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>` : ''}
      <select id="adItem" style="min-width:320px;max-width:520px" ${p.group ? '' : 'disabled'}><option value="">${p.group ? (items.length ? `Choose (${items.length})…` : 'None in the Drill String Master') : 'Choose the component first'}</option>${grouped}</select>
      <label class="small" style="display:flex;gap:4px;align-items:center">${p.group === 'Drill pipe' || p.group === 'HWDP' || p.group === 'Drill collar' ? 'Joints' : 'Pieces'} <input id="adQty" title="The length of the row is the joint length of the Drill String Master × this number; you can change the length afterwards" type="number" min="1" step="1" value="${esc(p.qty)}" style="width:64px"></label>
      <select id="adWhere" style="width:auto"><option value="top" ${p.where === 'top' ? 'selected' : ''}>on top (under the drill pipe)</option><option value="bottom" ${p.where === 'bottom' ? 'selected' : ''}>at the bottom</option></select>
      <button class="btn sm primary" id="adAdd" type="button" ${p.id ? '' : 'disabled'}>Add to BHA</button>
    </div></div>`;
}
function bindAddFromDb(root, master, p, add, rerender) {
  const g = $('#adGroup', root); if (!g) return;
  g.onchange = () => { p.group = g.value; p.tool = ''; p.id = ''; p.qty = p.group === 'Drill pipe' ? 30 : p.group === 'HWDP' ? 15 : 1; rerender(); };
  if ($('#adTool', root)) $('#adTool', root).onchange = (e) => { p.tool = e.target.value; p.id = ''; rerender(); };
  $('#adItem', root).onchange = (e) => { p.id = e.target.value; $('#adAdd', root).disabled = !p.id; };
  $('#adQty', root).onchange = (e) => { p.qty = Math.max(1, Math.round(Number(e.target.value) || 1)); };
  $('#adWhere', root).onchange = (e) => { p.where = e.target.value; };
  $('#adAdd', root).onclick = () => {
    const m = master.find((x) => String(x.id) === String(p.id)); if (!m) return;
    const row = { master_id: m.id, quantity: 1, fill_to_surface: false };
    for (const k of ['component_type', 'description', 'od_mm', 'id_mm', 'tj_od_mm', 'tj_id_mm', 'weight_kgm', 'length_m', 'connection']) row[k] = m[k] ?? null;
    // The joints (or pieces) added become the length of the row: joint length × joints.
    if (row.length_m !== null && (p.qty || 1) > 1) row.length_m *= p.qty;
    add(row, p.where);
    toast(`${m.description} added ${p.where === 'bottom' ? 'at the bottom' : 'on top'}`);
  };
}

// Editable component grid with live checks (same rules as the import), bit first (row 1 = bottom of the string).
function bhaComponentGrid(root, comps, { readOnly = false, master = [], holeSizeMm = null, bitInfo = null, onChange = () => {} } = {}) {
  const pick = { group: '', tool: '', id: '', qty: 1, where: 'top' };
  let bitBox = null; // the "Add bit at the bottom" panel when open
  const render = () => {
    const chk = BHA.validate(comps, { master, holeSizeMm });
    // The string as it hangs from the bit depth: rows above the one marked To surface are not in the hole.
    const fillAt = comps.findIndex((c) => c.fill_to_surface);
    const byRow = (i) => chk.issues.filter((x) => x.index === i);
    root.innerHTML = `<datalist id="dlMaster">${master.map((m) => `<option value="${esc(m.description)}">`).join('')}</datalist>
      <div class="scroll" style="max-height:520px"><table class="edit compact" id="bhaGrid"><thead><tr><th>#</th>${COMP_COLS.map(([, l, q]) => `<th class="${['length', 'linear_weight', 'depth', 'int'].includes(q) ? 'num' : ''}">${['length', 'linear_weight', 'depth'].includes(q) ? uh(l, q) : esc(l)}</th>`).join('')}<th>Checks</th>${readOnly ? '' : '<th></th>'}</tr></thead>
      <tbody>${comps.map((c, i) => {
        const iss = byRow(i);
        const cls = iss.some((x) => x.severity === 'error') ? 'row-error' : iss.some((x) => x.severity === 'warning') ? 'row-warn' : '';
        return `<tr data-i="${i}" class="${cls}${fillAt >= 0 && i > fillAt ? ' row-above' : ''}" ${fillAt >= 0 && i > fillAt ? 'title="Listed above the component marked To surface: not in the hole, not counted in the string length"' : ''}><td class="muted">${i + 1}${i === 0 ? ' <span class="tag">bottom</span>' : ''}${i === fillAt ? ' <span class="tag">to surface</span>' : fillAt >= 0 && i > fillAt ? ' <span class="tag">not counted</span>' : ''}</td>${COMP_COLS.map(([k, , q]) => {
          if (readOnly) return `<td class="${q === 'text' || q === 'type' ? '' : 'num'}">${q === 'check' ? (c[k] ? '✓' : '') : ['length', 'linear_weight', 'depth'].includes(q) ? esc(dv(c[k], q, 3)) : esc(c[k] ?? '')}</td>`;
          if (q === 'type') return `<td><select data-c="${k}" style="min-width:120px">${opt(BHA.TYPES, c[k] || BHA.classify(c.description))}</select></td>`;
          if (q === 'check') return `<td style="text-align:center"><input type="checkbox" data-c="${k}" style="width:auto" ${c[k] ? 'checked' : ''}></td>`;
          if (q === 'text') return `<td><input data-c="${k}" value="${esc(c[k] ?? '')}" ${k === 'description' ? 'list="dlMaster" style="min-width:200px"' : 'style="min-width:80px"'}></td>`;
          return `<td class="num"><input data-c="${k}" ${q !== 'int' ? `data-q="${q}"` : ''} type="number" step="any" style="width:80px" value="${esc(q === 'int' ? (c[k] ?? '') : q === 'depth' && c[k] !== null && c[k] !== undefined && c[k] !== '' ? Math.round(dn(c[k], q) * 100) / 100 : dn(c[k], q))}"></td>`;
        }).join('')}<td style="font-size:11.5px;max-width:260px">${iss.map((x) => `<div class="${x.severity}">${esc(x.message)}</div>`).join('')}</td>
        ${readOnly ? '' : `<td style="white-space:nowrap"><button class="x" data-up="${i}" title="Move up the string">↑</button><button class="x" data-down="${i}" title="Move toward the bit">↓</button><button class="x" data-rm="${i}" title="Remove">×</button></td>`}</tr>`;
      }).join('')}</tbody></table></div>
      ${chk.general.length ? issuesList(chk.general) : ''}
      ${readOnly ? '' : `${addFromDbHtml(master, pick)}<div class="toolbar" style="margin-top:8px"><button class="btn sm" id="addComp">+ Add a blank line on top</button><button class="btn sm primary" id="addBit">${comps[0] && comps[0].component_type === 'Bit' ? '✎ Bit at the bottom' : '+ Add bit at the bottom'}</button><span class="muted">Row 1 is the bottom of the string (the bit). Tick To surface on the drill pipe that reaches the rig floor: the components below it make the BHA and the string length, and its own length follows the bit depth. A description typed or picked from the Drill String Master fills its sizes.</span></div>${bitBox ? bitBoxHtml() : ''}`}`;
    if (readOnly) return;
    $$('[data-c]', root).forEach((el) => {
      el.onchange = () => {
        const i = Number(el.closest('tr').dataset.i); const k = el.dataset.c;
        let v = el.type === 'checkbox' ? el.checked : el.value;
        if (el.dataset.q) v = cv(el.value, el.dataset.q); else if (el.type === 'number') v = el.value === '' ? null : Number(el.value);
        comps[i][k] = v === '' ? null : v;
        if (k === 'description') {
          const m = master.find((x) => x.description === v);
          if (m) for (const f of ['component_type', 'od_mm', 'id_mm', 'tj_od_mm', 'tj_id_mm', 'weight_kgm', 'length_m', 'connection']) if (m[f] !== null && m[f] !== undefined) comps[i][f] = m[f];
          if (m) comps[i].master_id = m.id; else comps[i].component_type = BHA.classify(v, comps[i].component_type === 'Other' ? '' : null);
        }
        onChange(); render();
      };
    });
    $$('[data-rm]', root).forEach((b) => { b.onclick = () => { if (!askDelete(`component ${Number(b.dataset.rm) + 1}${comps[Number(b.dataset.rm)].description ? ` (${comps[Number(b.dataset.rm)].description})` : ''}`)) return; comps.splice(Number(b.dataset.rm), 1); onChange(); render(); }; });
    $$('[data-up]', root).forEach((b) => { b.onclick = () => { const i = Number(b.dataset.up); if (i < comps.length - 1) { [comps[i], comps[i + 1]] = [comps[i + 1], comps[i]]; onChange(); render(); } }; });
    $$('[data-down]', root).forEach((b) => { b.onclick = () => { const i = Number(b.dataset.down); if (i > 0) { [comps[i], comps[i - 1]] = [comps[i - 1], comps[i]]; onChange(); render(); } }; });
    $('#addComp', root).onclick = () => { comps.push({ component_type: 'Other', description: '', quantity: 1, length_m: null }); onChange(); render(); };
    bindAddFromDb(root, master, pick, (row, where) => {
      // On top: drill pipe goes to the top of the string; anything else goes on top of the BHA, under the drill pipe.
      const dp = row.component_type === 'Drill pipe' ? -1 : comps.findIndex((c) => c.component_type === 'Drill pipe');
      if (where === 'bottom') comps.unshift(row); else if (dp >= 0) comps.splice(dp, 0, row); else comps.push(row);
      onChange(); render();
    }, render);
    $('#addBit', root).onclick = () => { bitBox = bitBox ? null : bitStart(); render(); };
    if (bitBox) bindBitBox();
  };
  // Add a bit at the bottom: from 4.0 Bit (size, make, type, serial no.) or a bit of the Drill String Master; one bit, row 1.
  function bitStart() {
    const b = (typeof bitInfo === 'function' ? bitInfo() : bitInfo) || {};
    const cur = comps[0] && comps[0].component_type === 'Bit' ? comps[0] : null;
    const size = (cur && cur.od_mm) || b.size_mm || holeSizeMm || null;
    const desc = (cur && cur.description) || [size ? `${dv(size, 'length', 3)} ${ul('length')}` : '', b.manufacturer, b.bit_type, 'bit'].filter(Boolean).join(' ');
    return { master_id: (cur && cur.master_id) || '', description: desc, od_mm: size, serial_no: (cur && cur.serial_no) || b.serial_no || '', length_m: (cur && cur.length_m) || 0.3048, replace: !!cur, from4: !cur && !!b.size_mm };
  }
  function bitBoxHtml() {
    const x = bitBox; const bits = master.filter((m) => m.component_type === 'Bit');
    return `<div class="panel" id="bitBox" style="margin-top:10px;padding:10px 12px;background:var(--bg-soft, #f6f8f8)">
      <div style="font-weight:600;margin-bottom:6px">${x.replace ? 'Bit at the bottom (row 1)' : 'Add a bit at the bottom (row 1)'}</div>
      <div class="toolbar" style="flex-wrap:wrap;gap:8px;margin:0;align-items:flex-end">
        ${bits.length ? `<label class="small">Drill String Master<br><select id="bbM" style="min-width:220px"><option value="">– typed below –</option>${bits.map((m) => `<option value="${m.id}" ${String(m.id) === String(x.master_id) ? 'selected' : ''}>${esc(m.description)}${m.od_mm ? ` · ${esc(dv(m.od_mm, 'length', 3))}` : ''}</option>`).join('')}</select></label>` : ''}
        <label class="small">Description<br><input id="bbD" value="${esc(x.description)}" style="min-width:220px"></label>
        <label class="small">Size / OD (${esc(ul('length'))})<br><input id="bbS" type="number" step="any" value="${esc(dn(x.od_mm, 'length'))}" style="width:90px"></label>
        <label class="small">Serial no.<br><input id="bbN" value="${esc(x.serial_no || '')}" style="width:110px"></label>
        <label class="small">Length (${esc(ul('depth'))})<br><input id="bbL" type="number" step="any" value="${esc(dn(x.length_m, 'depth'))}" style="width:80px"></label>
        <button class="btn sm primary" id="bbAdd" type="button">${x.replace ? 'Update the bit' : 'Add bit at the bottom'}</button><button class="btn sm" id="bbX" type="button">Cancel</button>
      </div>${x.from4 ? '<div class="muted small" style="margin-top:4px">Filled from 4.0 Bit of this report.</div>' : ''}</div>`;
  }
  function bindBitBox() {
    const x = bitBox;
    if ($('#bbM', root)) $('#bbM', root).onchange = (e) => { const m = master.find((q) => String(q.id) === e.target.value); x.master_id = m ? m.id : ''; if (m) { x.description = m.description; x.od_mm = m.od_mm ?? x.od_mm; if (m.length_m) x.length_m = m.length_m; } render(); };
    $('#bbX', root).onclick = () => { bitBox = null; render(); };
    $('#bbAdd', root).onclick = () => {
      const od = cv($('#bbS', root).value, 'length'); const L = cv($('#bbL', root).value, 'depth');
      const desc = $('#bbD', root).value.trim();
      if (!desc) { toast('Type the bit description.', true); return; }
      const m = master.find((q) => String(q.id) === String(x.master_id));
      const row = { ...(x.replace ? comps[0] : {}), component_type: 'Bit', description: desc, od_mm: od, id_mm: x.replace ? comps[0].id_mm ?? null : null, serial_no: $('#bbN', root).value.trim() || null, length_m: L, quantity: 1, fill_to_surface: false, master_id: m ? m.id : null };
      if (m) for (const k of ['weight_kgm', 'connection']) if (m[k] !== null && m[k] !== undefined) row[k] = m[k];
      if (x.replace) comps[0] = row; else comps.unshift(row);
      bitBox = null; onChange(); render();
      toast(x.replace ? 'Bit updated (row 1).' : 'Bit added at the bottom (row 1).');
    };
  }
  render();
  return { render };
}

// Schematic panel: view picker, the drawing, click a component for its details, PNG / PDF export.
function schematicPanel(root, getData) {
  let view = localStorage.getItem('s2view') || 'full';
  let selected = null;
  const render = () => {
    const d = getData();
    if (!d || !d.components.length) { root.innerHTML = '<div class="empty">No components to draw yet.</div>'; return; }
    const string = BHA.stringDepths(d.components.map((c) => ({ ...c, component_type: c.component_type || BHA.classify(c.description) })), d.bitDepthM);
    const sch = bhaSchematicSvg(string, { view, title: d.title, holeSizeMm: d.holeSizeMm, casing: d.casing, selected, bitDepthM: d.bitDepthM });
    const sel = selected !== null ? string.rows[selected] : null;
    root.innerHTML = `<div class="toolbar"><div class="tabs" style="margin:0;border:0">${SCHEMATIC_VIEWS.map(([k, l]) => `<button data-v="${k}" class="${k === view ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
        <span class="spacer"></span><button class="btn sm" id="xPng">Export PNG</button><button class="btn sm" id="xPdf">Export PDF</button></div>
      <div class="kpis">${kpi('Total string length', esc(fmtQ(string.total_length_m, 'depth', 1)))}${kpi('BHA length', esc(fmtQ(string.bha_length_m, 'depth', 1)), `${string.bha_count} components below the drill pipe`)}
        ${kpi('Weight in air', esc(fmtQ(string.air_weight_kg, 'mass', 0)), 'sum of weight per length × length')}${kpi('Bit depth', esc(fmtQ(d.bitDepthM, 'depth', 1)))}</div>
      <div style="display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:12px;align-items:start">
        <div class="scroll" style="max-height:900px;background:#fff;border:1px solid var(--line);border-radius:8px" id="schBox">${sch.svg}</div>
        <div class="panel" style="margin:0" id="schSel">${sel ? `<h2>${esc(`${selected + 1}. ${sel.description}`)}</h2>
          <table class="compact data">${[['Type', esc(sel.component_type)], ['Serial no.', esc(sel.serial_no || '–')], ['OD', esc(fmtQ(sel.od_mm, 'length'))], ['ID', esc(fmtQ(sel.id_mm, 'length'))],
            ['Tool joint OD', esc(fmtQ(sel.tj_od_mm, 'length'))], ['Tool joint ID', esc(fmtQ(sel.tj_id_mm, 'length'))], ['Weight', esc(fmtQ(sel.weight_kgm, 'linear_weight', 1))],
            ['Length', esc(fmtQ(sel.total_length_m, 'depth', 2))],
            ['Top depth', esc(fmtQ(sel.top_md_m, 'depth', 1))], ['Bottom depth', esc(fmtQ(sel.bottom_md_m, 'depth', 1))], ['Connection', esc(sel.connection || '–')]].map(([k, v]) => `<tr><td class="muted">${k}</td><td>${v}</td></tr>`).join('')}</table>`
    : '<div class="muted">Click a component on the drawing to see its details.</div>'}</div></div>`;
    $$('[data-v]', root).forEach((b) => { b.onclick = () => { view = b.dataset.v; localStorage.setItem('s2view', view); render(); }; });
    $$('#schBox g.comp', root).forEach((g) => { g.addEventListener('click', () => { selected = Number(g.dataset.i); render(); }); });
    const fname = `${(d.title || 'drill-string').replace(/[^\w.-]+/g, '_')}_${view}`;
    $('#xPng', root).onclick = () => exportSchematicPng(sch, fname).catch((e) => toast(e.message, true));
    $('#xPdf', root).onclick = () => exportSchematicPdf(sch, fname).catch((e) => toast(e.message, true));
  };
  render();
  return { render };
}

// Full BHA editor (modal): name, hole size, components, checks, schematic, save / approve / copy / master.
async function bhaDialog(id, { wellId = null, bitDepthM = null, casing = [], onDone = () => {} } = {}) {
  const master = await call('listDrillStringMaster', {});
  const b = id ? await call('getBha', id, { bitDepthM }) : { name: '', well_id: wellId, status: 'Draft', components: [] };
  const comps = b.components.map((c) => ({ ...c }));
  // Approved BHAs can be changed and deleted too (the change is logged; the BHA stays approved).
  const ro = !can('edit');
  const m = openModal({
    title: id ? `${b.name}${b.well_name ? ` · ${b.well_name}` : ' · BHA Master'}` : 'New BHA', size: 'large',
    body: `<div class="formrow" id="bf">${fields([{ k: 'name', label: 'BHA name', req: true, cls: 'wide', ro }, { k: 'bha_no', label: 'BHA no.', type: 'number', ro }, { k: 'hole_size_mm', label: 'Hole size', type: 'number', q: 'hole_size', ro }, { k: 'purpose', label: 'Purpose', ro }, { k: 'notes', label: 'Notes', cls: 'full', ro }], b)}</div>
      <div style="margin:6px 0">${pill(b.status)} ${b.source ? `<span class="tag">${esc(b.source)}</span>` : ''} ${b.source_file ? `<span class="muted">${esc(b.source_file)}</span>` : ''} ${b.approved_by ? `<span class="muted">approved by ${esc(b.approved_by)} ${esc(b.approved_at)}</span>` : ''}</div>
      <div class="tabs"><button data-bt="grid" class="on">Components</button><button data-bt="sch">Schematic</button></div>
      <div id="bGrid"></div><div id="bSch" style="display:none"></div>`,
    buttons: [
      ...(id && can('edit') ? [{ label: 'Delete', cls: 'danger', onClick: async () => {
        const reps = await call('bhaReports', id);
        const q = `Delete ${b.status === 'Approved' ? 'the approved' : 'this'} BHA "${b.name}"?${reps.length ? `\n\nIt is on ${reps.length} daily report${reps.length === 1 ? '' : 's'} (#${reps.map((r) => r.report_no).join(', #')}): ${reps.length === 1 ? 'that report' : 'those reports'} will have no BHA until you choose another.` : ''}\n\nThis cannot be undone.`;
        if (!confirm(q)) return false;
        await call('deleteBha', id, { force: reps.length > 0 }); toast('BHA deleted'); onDone(null); return true;
      } }] : []),
      ...(id && can('edit') ? [{ label: b.well_id ? 'Save to BHA Master' : 'Copy to the current well', onClick: async () => { const nid = await call('copyBha', id, { wellId: b.well_id ? null : (wellId || S1.wellId) }); toast(b.well_id ? 'Saved in the BHA Master' : 'Copied to the well as a draft'); onDone(b.well_id ? null : nid); return true; } }] : []),
      ...(id && b.status === 'Approved' && can('edit') ? [{ label: 'Copy as a new draft', onClick: async () => { const nid = await call('copyBha', id, { wellId: b.well_id }); toast('Copied as a new draft'); onDone(nid); bhaDialog(nid, { wellId, bitDepthM, casing, onDone }); return true; } }] : []),
      'spacer', { label: 'Close' },
      ...(!ro ? [{ label: 'Save', cls: 'primary', onClick: async (mm) => {
        const head = readFields($('#bf', mm.body));
        const nid = await call('saveBha', { ...head, id: id || null, well_id: b.well_id ?? wellId, row_version: b.row_version, components: comps });
        toast('BHA saved'); onDone(nid); return true;
      } }] : []),
      ...(id && b.status !== 'Approved' && can('approve') ? [{ label: 'Approve', cls: 'primary', onClick: async () => { await call('approveBha', id); toast('BHA approved'); onDone(id); return true; } }] : []),
    ],
  });
  const holeOf = () => { const v = $('[data-k="hole_size_mm"]', m.body); return v && v.value !== '' ? cv(v.value, 'hole_size') : b.hole_size_mm; };
  const grid = bhaComponentGrid($('#bGrid', m.body), comps, { readOnly: ro, master, holeSizeMm: holeOf() });
  const sch = schematicPanel($('#bSch', m.body), () => ({ components: comps, bitDepthM: bitDepthM ?? comps.reduce((a, c) => a + (Number(c.length_m) || 0), 0), title: $('[data-k="name"]', m.body).value || 'BHA', holeSizeMm: holeOf(), casing }));
  $$('[data-bt]', m.body).forEach((t) => { t.onclick = () => { $$('[data-bt]', m.body).forEach((x) => x.classList.toggle('on', x === t)); $('#bGrid', m.body).style.display = t.dataset.bt === 'grid' ? '' : 'none'; $('#bSch', m.body).style.display = t.dataset.bt === 'sch' ? '' : 'none'; if (t.dataset.bt === 'sch') sch.render(); else grid.render(); }; });
  return m;
}

// BHA list for a well and the BHA Master.
s1view('s2-bha', async (o = {}) => {
  const wells = await call('listWellMasters', {});
  if (!S1.wellId && wells.length) setWell(wells[0].id);
  await loadUnits(S1.wellId);
  const [mine, tpl, others] = await Promise.all([S1.wellId ? call('listBhas', { wellId: S1.wellId }) : [], call('listBhas', { master: true }), call('listBhas', {})]);
  const reopen = () => window.S1VIEWS['s2-bha'](o);
  const cols = (withWell) => [
    { k: 'bha_no', label: 'No.', num: true }, { k: 'name', label: 'Name', fmt: (r) => `<b>${esc(r.name)}</b>` }, ...(withWell ? [{ k: 'well_name', label: 'Well' }] : []),
    { k: 'hole_size_mm', label: 'Hole size', q: 'hole_size', d: 3 }, { k: 'components', label: 'Components', num: true }, { k: 'source', label: 'Source' },
    { k: 'reports', label: 'Reports', num: true }, { k: 'status', label: 'Status', fmt: (r) => pill(r.status) }, { k: 'updated_at', label: 'Last change' },
  ];
  main.innerHTML = `<div class="page-head"><div><div class="crumb">Stage 2 · Drill string</div><h1>BHA configurations</h1></div><span class="spacer"></span>
      ${can('edit') ? '<button class="btn" id="impB">Import BHA (Excel / PDF / picture)</button><button class="btn primary" id="newB">+ New BHA</button>' : ''}</div>
    <div class="wellbar"><span class="muted">Well</span><select id="bw">${wells.map((w) => `<option value="${w.id}" ${w.id === S1.wellId ? 'selected' : ''}>${esc(w.name)} · ${esc(w.well_code)}</option>`).join('')}</select></div>
    <div class="panel"><h2>BHAs on this well</h2>${dataTable(cols(false), mine, { empty: 'No BHA on this well yet. Import a tally, build one from the Drill String Master, or copy one from the BHA Master or another well.', cls: 'data compact', rowAttr: (r) => `class="clickable" data-b="${r.id}"` })}</div>
    <div class="panel"><h2>BHA Master (saved BHAs for any well)</h2>${dataTable(cols(false), tpl, { empty: 'Nothing saved yet. Open a BHA and choose "Save to BHA Master".', cls: 'data compact', rowAttr: (r) => `class="clickable" data-b="${r.id}"` })}</div>
    <div class="panel"><h2>Other wells' BHAs</h2>${dataTable(cols(true), others.filter((x) => x.well_id !== S1.wellId), { empty: 'No other wells have BHAs yet.', cls: 'data compact', rowAttr: (r) => `class="clickable" data-b="${r.id}"`,
      tools: can('edit') ? (r) => `<button class="btn sm" data-copy="${r.id}">Copy to this well</button>` : null })}</div>
    <div class="panel"><h2>Import history</h2><div id="bh"></div></div>`;
  $('#bw').onchange = (e) => { setWell(e.target.value); reopen(); };
  if ($('#newB')) $('#newB').onclick = () => bhaDialog(null, { wellId: S1.wellId, onDone: reopen });
  if ($('#impB')) $('#impB').onclick = () => openImport('bha', { wellId: S1.wellId, title: 'Import BHA tally', onDone: reopen, options: { name: null } });
  $$('tr[data-b]').forEach((tr) => tr.addEventListener('click', (ev) => { if (ev.target.closest('button')) return; bhaDialog(Number(tr.dataset.b), { wellId: S1.wellId, onDone: reopen }); }));
  $$('[data-copy]').forEach((b) => { b.onclick = async (ev) => { ev.stopPropagation(); await call('copyBha', Number(b.dataset.copy), { wellId: S1.wellId }); toast('Copied to this well as a draft'); reopen(); }; });
  $('#bh').innerHTML = await importHistoryHtml('bha', S1.wellId);
  bindImportHistory($('#bh'), 'bha', reopen);
}, 's2-bha');

// ---------- daily report sections ----------
// Internal keys (2.1 ...) stay as they were saved and checked; the report shows them numbered 1.0 to 18.0, grouped.
// Build 93: product inventory (2.13) and fluid inventory (2.14) are one section on screen, 13.0 Daily transaction: a
// drop-down chooses the transaction (TXN). Both keep their own key, data and checks; in the comments of this file "13.0"
// still means the product part (2.13) and "14.0" the fluid part (2.14).
// 'inv' (Active inventory) is a view of both together, with nothing of its own to save.
const S2_TABS = [
  ['2.1', '1.0', 'Well information'], ['2.2', '2.0', 'Cased hole'], ['2.3', '3.0', 'Open hole'], ['wp', '3.1', 'Well profile'], ['2.4', '4.0', 'Bit information'], ['2.5', '5.0', 'BHA'],
  ['2.7', '6.0', 'BHA visualization'], ['2.9', '8.0', 'Time distribution'], ['2.8', '9.0', 'Drilling parameters'],
  ['2.10', '10.0', 'Mud properties'], ['2.11', '11.0', 'Mud pumps'], ['2.12', '12.0', 'Solids control equipment'],
  ['2.13', '13.0', 'Daily transaction'], ['2.14', '13.0', 'Daily transaction'], ['tk', '14.0', 'Tank schematic'], ['2.15', '15.0', 'Product concentration'], ['inv', '∑', 'Active inventory'],
  ['2.16', '16.0', 'Hydraulics'], ['ur', '17.0', 'User remarks'], ['sc', '18.0', 'Daily service charges'],
];
const S2_GROUPS = [['Well and hole', ['2.1', '2.2', '2.3', 'wp', '2.4']], ['Drill string and BHA', ['2.5', '2.7']], ['Operations', ['2.9', '2.8']], ['Fluids and circulation', ['2.10', '2.11']], ['Solids control', ['2.12']], ['Inventory', ['2.13', 'tk', '2.15', 'inv']], ['Hydraulics', ['2.16']], ['Remarks and charges', ['ur', 'sc']]];
// The section of the menu a key is shown under.
const navOf = (k) => (k === '2.14' ? '2.13' : k);
// 13.0 Daily transaction: [key, name in the drop-down, what it is for, choices: [section, kind of line, name]].
const TXN = [
  ['use', 'Daily product usage', 'Products used today to mix new mud or to treat the mud', [['2.13', 'consumption', '']]],
  ['recv', 'Daily product received', 'Products that arrived on location today', [['2.13', 'receipt', '']]],
  ['ret', 'Daily product return', 'Products sent back to the warehouse or to another rig', [['2.13', 'transfer_out', '']]],
  ['vol', 'Volume transaction', 'Mud received, returned, moved, emptied, converted or mixed', [['2.14', 'receipt', 'Receive whole mud'], ['2.14', 'transfer_out', 'Return mud'], ['2.14', 'transfer', 'Tank transfer'],
    ['2.14', 'empty', 'Empty ACTIVE / RESERVE'], ['2.14', 'conv', 'Mud conversion'], ['2.14', 'mix', 'Mixing (new mud)']]],
  ['loss', 'Daily losses', 'Mud lost today from the tanks or downhole', [['2.14', 'loss', '']]],
  ['adj', 'Adjustment', 'Corrections of the product stock or of the mud volume', [['2.13', 'adjustment', 'Product stock'], ['2.14', 'adjustment', 'Mud volume']]],
];
// What each choice of the second drop-down is for.
const TXN_ABOUT = { '2.14:receipt': 'Mud brought to location: the volume, the fluid and the tanks it goes into', '2.14:transfer_out': 'Mud sent back to the mud plant, to another rig or to disposal', '2.14:transfer': 'Mud moved from one tank to another',
  '2.14:empty': 'All the mud out of the Active or the Reserve tanks in one step', '2.14:conv': 'Change the well from one mud system to another', '2.14:mix': 'New mud mixed today: water, base fluid and products',
  '2.13:adjustment': 'Damaged, returned or counted products', '2.14:adjustment': 'Gain, influx or a correction to the measured volume' };
const txnOf = (sec, sub) => TXN.find((g) => g[3].some((x) => x[0] === sec && x[1] === sub)) || null;
// A part of 13.0 that folds away. st: where open or closed is remembered; id: element of the summary filled later.
const foldBox = (st, key, title, html, o = {}) => `<details class="tx-fold" data-fold="${key}" ${((st.folds || {})[key] ?? !!o.open) ? 'open' : ''}><summary><b>${title}</b>${o.id ? ` <span class="muted small" id="${o.id}"></span>` : o.note ? ` <span class="muted small">${o.note}</span>` : ''}</summary><div class="tx-fold-b">${html}</div></details>`;
const bindFolds = (body, st) => $$('[data-fold]', body).forEach((d) => { $('summary', d).addEventListener('click', () => { (st.folds || (st.folds = {}))[d.dataset.fold] = !d.open; }); });
const secNo = (k) => (S2_TABS.find((t) => t[0] === k) || [k, k])[1];
const secName = (k) => { const t = S2_TABS.find((x) => x[0] === k); return t ? `${t[1]} ${t[2]}` : k; };
// Checks: a click on a check opens its section, scrolls to the line or field and highlights it, says what to do and,
// where the answer is clear, offers a button that does it.
const goNorm = (s) => String(s || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[:*]/g, ' ').replace(/\s+/g, ' ').trim();
// No route for a check: the field, column or line of the section whose name is in the message.
function goGuess(body, msg) {
  const m = String(msg || '').toLowerCase();
  const q = (String(msg || '').match(/"([^"]+)"/) || [])[1];
  if (q) { const inp = $$('input', body).find((x) => x.value === q); if (inp) return inp.closest('tr') || inp.closest('.field') || inp; }
  let best = null; let bl = 3;
  for (const el of $$('.field > label, th, td:first-child, h3', body)) {
    const t = goNorm(el.textContent);
    if (t.length > bl && m.includes(t)) { best = el; bl = t.length; }
  }
  if (!best) return null;
  if (best.tagName === 'LABEL') return best.closest('.field') || best;
  if (best.tagName === 'TD') return best.closest('tr');
  if (best.tagName === 'TH') return best.closest('table');
  return best.nextElementSibling || best;
}
function goFlash(el) {
  if (!el) return;
  for (let d = el.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) d.open = true;
  el.scrollIntoView({ block: 'center' });
  el.classList.remove('go-hl'); void el.offsetWidth; el.classList.add('go-hl');
  clearTimeout(el._goT); el._goT = setTimeout(() => el.classList.remove('go-hl'), 6000);
}
// The note at the foot of the window: the check, what to do, and the quick fix.
function goNote(title, tip, fix) {
  let n = $('#goNote');
  if (!n) { n = document.createElement('div'); n.id = 'goNote'; document.body.appendChild(n); }
  n.className = 'go-note';
  n.innerHTML = `<div class="gn-t">${esc(msgUnits(title))}</div>${tip ? `<div class="gn-tip">${esc(tip)}</div>` : ''}<div class="gn-act">${fix ? `<button class="btn sm primary" type="button" data-gnfix="1">${esc(fix.label)}</button>` : ''}<button class="btn sm" type="button" data-gnx="1">Close</button></div>`;
  $('[data-gnx]', n).onclick = () => n.classList.add('hidden');
  if (fix) $('[data-gnfix]', n).onclick = async () => { n.classList.add('hidden'); await fix.run(); };
  clearTimeout(n._t); n._t = setTimeout(() => n.classList.add('hidden'), 45000);
}
const goHide = () => { const n = $('#goNote'); if (n) n.classList.add('hidden'); };
const secHead = (k, extra = '') => { const t = S2_TABS.find((x) => x[0] === k); return `<div class="sec-head"><span class="sec-no">${esc(t[1])}</span><h2>${esc(t[2])}</h2>${extra}</div>`; };

// The sections used to have a screen of their own; they are now part of the Daily report window.
s1view('s2-report', async (o = {}) => { if (o.id) go('report', { id: o.id, tab: o.tab }); else go('reports'); }, 's2-report');

// Sections 1.0 to 11.0 of a saved daily report, drawn inside the Daily report window (host).
// o: { id, tab, onDirty }. Returns { save(strict), validate(), tab(), dirty() }.
async function mountReportSections(host, o) {
  const [data, mud0, pu0, so0, in0, fl0, dm0] = await Promise.all([call('getReportS2', o.id), call('getReportMud', o.id), call('getReportPumps', o.id), call('getReportSolids', o.id), call('getReportInventory', o.id), call('getReportFluids', o.id), call('getDmr', o.id)]);
  await loadUnits(data.report.well_id);
  const L = data.lookups;
  // Working copy of every section.
  const st = {
    s2: { ...data.s2 }, casing: data.casing.map((c) => ({ ...c })), openhole: { ...data.openhole }, bit: { ...data.bit, nozzles: (data.bit.nozzles || []).map((z) => ({ ...z })) },
    time: data.time.map((t) => ({ ...t, from_time: null, to_time: null })), bha: data.bha,
    well_fluids: (data.well_fluids || []).map((f) => ({ ...f })),
  };
  const cpFluid = (f) => ({ ...f, checks: (f.checks || []).map((c) => ({ ...c })), extra: (f.extra || []).map((x) => ({ ...x, values: [...(x.values || [])] })) });
  const md = { ...cpFluid(mud0), fluid2: mud0.fluid2 ? cpFluid(mud0.fluid2) : null };
  delete md.check; delete md.spec;
  if (!md.checks.length) md.checks.push({});
  if (md.fluid2 && !md.fluid2.checks.length) md.fluid2.checks.push({});
  // 10.0 shows one fluid at a time: 1 (the fluid of the report) or 2 (a second fluid, for example WBM beside OBM).
  let mudView = 1;
  if (!st.time.length) st.time.push({ hours: null, category: '', description: '', npt: false });
  if (!st.bit.nozzles.length) st.bit.nozzles.push({ count: null, size_32nd: null });
  // 3.0 Open hole: the current / end MD is the MD of 1.0 when it was left blank.
  if ((st.openhole.end_md_m === null || st.openhole.end_md_m === undefined) && st.s2.md_m !== null && st.s2.md_m !== undefined) st.openhole.end_md_m = st.s2.md_m;
  let tab = o.tab === '2.6' ? '2.5' : S2_TABS.some((t) => t[0] === o.tab) ? o.tab : '2.1';
  let check = data.check;
  let spec = mud0.spec;
  // Build 82: the second fluid has a mud programme specification of its own (the interval chosen for it, else the
  // interval of its fluid type).
  let spec2 = mud0.spec2 || null;
  // Build 91: with the specification typed on screen over the one of the programme.
  const specNow = () => MudCalc.withSpecEdits(spec && spec.programme ? spec : null, md.spec_edits);
  const spec2Now = () => (md.fluid2 ? MudCalc.withSpecEdits(spec2 && spec2.programme ? spec2 : null, md.fluid2.spec_edits) : null);
  const evalMud = () => { const a = specNow(); const b = spec2Now(); return MudCalc.evaluateAll(md, (a && a.limits) || null, (b && b.limits) || null); };
  const loadSpec2 = async () => { if (!md.fluid2) { spec2 = null; return; } try { spec2 = await call('getMudSpec2', o.id, { fluid_type: md.fluid2.fluid_type, interval_id: md.fluid2.interval_id || null }, st.s2.md_m ?? null); } catch (e) { /* keep the last one */ } };
  let mudCheck = evalMud();
  // Mud pumps: the pumps of the well configuration; only the SPM is entered.
  const pu = { ...pu0, pumps: pu0.pumps.map((p) => ({ ...p })), refresh: false };
  let pumpCheck = pu0.check;
  // Solids control: equipment from the well configuration; screens, hours, oil on cuttings and densities entered.
  const so = { ...so0, shakers: so0.shakers.map((u) => ({ ...u, screens: (u.screens || []).map((x) => ({ ...x })) })), equipment: so0.equipment.map((u) => ({ ...u, screens: (u.screens || []).map((x) => ({ ...x })) })), fromConfig: false };
  let solidsCheck = so0.check;
  // Product inventory: the day's transactions; stock, cost and volume added come back from the checks.
  const cpMix = (m) => ({ ...m, transfers: (m.transfers || []).map((t) => ({ ...t })) });
  const iv = { ...in0, tx: in0.tx.map((t) => ({ ...t })), mixes: (in0.mixes || []).map(cpMix), sub: 'consumption' };
  let invCheck = in0.check;
  // Daily and cumulative cost: products consumed (13.0) and whole mud received (14.0).
  // Build 91: with the mud engineer service and daily services of 18.0 (third figure), for the planned / actual cards.
  const costOut = () => {
    const svc = [...dm.engineering, ...dm.services].reduce((a, l) => a + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0);
    if (o.onCost) o.onCost(invCheck.totals.daily_cost + flCheck.totals.fluid_cost, iv.cost_before + fl.cost_before, svc);
  };
  // Fluid inventory: the day's movements per pit and the hole, measured volumes; volumes come back from the checks.
  const fl = { ...fl0, tx: fl0.tx.map(cpTx), measured: { ...fl0.measured }, roles: { ...(fl0.roles || {}) }, base_roles: { ...(fl0.base_roles || {}) }, equal: { add: ((fl0.equal || {}).add || []).map((g) => ({ ...g, pits: [...g.pits] })), remove: [...((fl0.equal || {}).remove || [])] }, sub: 'receipt' };
  let flCheck = fl0.check;
  fl.check = flCheck;
  // The mixes of 13.0 go with the fluid lines: their water, base fluid and transfers are 14.0 lines.
  fl.conv = fl0.conv ? JSON.parse(JSON.stringify(fl0.conv)) : null;
  const flPayload = () => ({ tx: fl.tx, measured: fl.measured, include_treatment: fl.include_treatment, fill_loc: fl.fill_loc, fill_dist: fl.fill_dist || null, roles: fl.roles, equal: fl.equal, mixes: iv.mixes, conv: fl.conv, mud_fluid: md.fluid_type || null });
  fl.mixView = () => ({ mixes: iv.mixes, check: invCheck });
  // Well geometry as typed in 1.0 to 5.0, for the hole volume.
  // 5.0: the BHA and string pulled out of the hole (bit depth 0, nothing in the hole).
  const isOut = () => !!st.s2.string_out || st.s2.bit_depth_m === 0;
  const bitAt = () => (isOut() ? 0 : st.s2.bit_depth_m ?? st.s2.md_m);
  const geoPayload = () => ({ md_m: st.s2.md_m, bit_depth_m: isOut() ? 0 : st.s2.bit_depth_m, string_out: isOut(), bha_id: st.s2.bha_id, casing: st.casing, openhole: st.openhole, bit_size_mm: st.bit.size_mm, well_fluids: st.well_fluids });
  const volOut = () => { if (o.onVolume) o.onVolume(`${dv(flCheck.totals.circulating_m3, 'volume', 1) || '0'} ${ul('volume')}`); };
  let dirty = false;
  let hydCheck = { errors: [], warnings: [] }; // 16.0 Hydraulics
  // 17.0 User remarks and 18.0 Daily service charges (saved with saveDmr, used by GENERATE DMR).
  const rtHtml = (h, t) => h || RichText.toHtml(RichText.fromText(t || ''));
  const dm = { treatment: dm0.treatment || '', comments: dm0.comments || '', treatment_html: rtHtml(dm0.treatment_html, dm0.treatment), comments_html: rtHtml(dm0.comments_html, dm0.comments), engineering: dm0.engineering.map((l) => ({ ...l })), services: dm0.services.map((l) => ({ ...l })),
    suggest: dm0.suggest, currency: dm0.currency, carried: dm0.carried, sections: dm0.sections || [], section_id: dm0.section_id || null, prior: dm0.prior || { engineering: {}, services: {} }, sub: 'engineering', dirty: false,
    // Build 90: the daily ME service rate, typed in the Report header; the 18.0 mud engineer service lines follow it.
    me_rate: dm0.me_rate ?? null,
    // Build 91: typed on this report (manual), or worked out from the monthly engineering charge of the well.
    me_rate_manual: !!dm0.me_rate_manual, me_charge: dm0.me_charge || null };
  const dmLines = (k) => dm[k].filter((l) => String(l.description || '').trim() || (l.qty !== null && l.qty !== undefined) || (l.rate !== null && l.rate !== undefined));
  const dmCheck = () => {
    const errors = [];
    if (dm.me_rate !== null && dm.me_rate < 0) errors.push({ section: 'sc', message: 'The ME service rate (Report header) cannot be negative.' });
    for (const k of ['engineering', 'services']) {
      const nm = k === 'engineering' ? 'Daily mud engineer service' : 'Daily services';
      dmLines(k).forEach((l, i) => {
        if (!String(l.description || '').trim()) errors.push({ section: 'sc', message: `${nm}, line ${i + 1}: type a description (for example ${k === 'engineering' ? 'Mud Supervisor-1' : 'Solids control package'}) or remove the line.` });
        if ((l.qty !== null && l.qty < 0) || (l.rate !== null && l.rate < 0)) errors.push({ section: 'sc', message: `${nm}, line ${i + 1}: quantity and rate cannot be negative.` });
      });
    }
    return errors;
  };
  const payload = () => ({ ...st.s2, casing: st.casing, openhole: st.openhole, bit: st.bit, well_fluids: st.well_fluids, time: st.time.filter((t) => t.hours || t.category || t.description).map((t) => ({ ...t, from_time: null, to_time: null })) });
  const mudPayload = () => ({ ...md, checks: md.checks, interval_id: st.s2.interval_id, md_m: st.s2.md_m });
  const pumpPayload = () => pu.pumps.map((p) => ({ pump_id: p.pump_id, spm: p.spm }));
  const solidsPayload = () => ({ fromConfig: so.fromConfig, shakers: so.shakers, equipment: so.equipment });
  const flowNow = () => (pumpCheck && pumpCheck.totals ? pumpCheck.totals.flow_m3min : null);
  host.innerHTML = `<div class="toolbar" style="margin-bottom:6px"><h2 style="margin:0">Report sections</h2><span class="spacer"></span>
      <button class="btn" id="val">Validate</button>${can('edit') ? '<button class="btn primary" id="svv">Validate & save</button>' : ''}</div>
    ${data.carried ? `<div class="notice">Started from report #${esc(data.prev.report_no)}: casing, open hole, bit, BHA and people are carried forward. Check them and save.</div>` : ''}
    ${mud0.legacy ? '<div class="notice">The mud checks of this report were entered on the old mud properties screen: they are shown in 10.0 Mud properties. Check the fluid type and save.</div>' : ''}
    ${data.s2.validated_at ? `<div class="notice ok">Validated and saved by ${esc(data.s2.validated_by)} at ${esc(data.s2.validated_at)}.</div>` : ''}
    <div class="secnav-wrap">
      <nav class="secnav" id="s2tabs" aria-label="Report sections">${S2_GROUPS.map(([g, keys]) => `<div class="secnav-group">${esc(g)}</div>${keys.map((k) => `<button data-t="${k}"></button>`).join('')}`).join('')}</nav>
      <div class="secmain"><div id="s2body"></div><h3>Checks</h3><div id="s2check"></div></div>
    </div>`;
  const markDirty = () => { dirty = true; if (o.onDirty) o.onDirty(); };
  const allChecks = () => ({ errors: [...check.errors, ...mudCheck.errors, ...pumpCheck.errors, ...solidsCheck.errors, ...invCheck.errors, ...flCheck.errors, ...hydCheck.errors, ...dmCheck()], warnings: [...check.warnings, ...mudCheck.warnings, ...pumpCheck.warnings, ...solidsCheck.warnings, ...invCheck.warnings, ...flCheck.warnings] });
  const showCheck = () => {
    const a = allChecks();
    const items = [...a.errors.map((e) => ({ severity: 'error', message: `[${secName(e.section)}] ${e.message}` })), ...a.warnings.map((e) => ({ severity: 'warning', message: `[${secName(e.section)}] ${e.message}` }))];
    $('#s2check').innerHTML = issuesList(items, 'All sections check out.');
    const src = [...a.errors, ...a.warnings];
    $$('#s2check .issues-list li').forEach((li, n) => { const e = src[n]; if (!e || li.classList.contains('ok')) return; li.classList.add('go'); li.title = 'Click to go to the problem'; li.onclick = () => goCheck(e); });
    $$('#s2tabs [data-t]').forEach((b) => {
      const k = b.dataset.t;
      const n = a.errors.filter((e) => navOf(e.section) === k).length;
      const w = a.warnings.filter((e) => navOf(e.section) === k).length;
      const t = S2_TABS.find((x) => x[0] === k);
      b.classList.toggle('on', k === navOf(tab));
      b.title = n ? `${n} to correct` : w ? `${w} warning${w > 1 ? 's' : ''}` : '';
      b.innerHTML = `<span class="no">${esc(t[1])}</span><span class="nm">${esc(t[2])}</span>${n ? `<span class="badge bad">${n}</span>` : w ? '<span class="dot warn"></span>' : ''}`;
    });
  };
  let tmr;
  const recheck = () => { clearTimeout(tmr); tmr = setTimeout(async () => { try { check = await call('validateReportS2', o.id, payload()); showCheck(); renderCalc(); } catch (e) { /* shown */ } }, 350); };
  const changed = () => { markDirty(); recheck(); };
  const calcBox = (label, val) => `<div class="field"><label>${esc(label)}</label><div class="calc">${val}</div></div>`;
  let renderCalc = () => {};
  const bind = (root, obj) => {
    $$('[data-k]', root).forEach((el) => {
      el.addEventListener('change', () => {
        const v = readFields(el.parentElement)[el.dataset.k];
        obj[el.dataset.k] = v;
        changed();
      });
    });
  };
  const body = $('#s2body');

  const tabs = {
    '2.1': () => {
      body.innerHTML = `${secHead('2.1')}<div class="formrow" id="wi">${fields([
        { k: 'dmr_no', label: 'DMR report number' }, { k: 'report_time', label: 'Report time', type: 'time' },
        { k: 'engineer1_id', label: 'Engineer 1', type: 'select', options: L.engineers.map((e) => [e.id, `${e.name}${e.employee_id ? ` (${e.employee_id})` : ''}`]) },
        { k: 'engineer2_id', label: 'Engineer 2', type: 'select', options: L.engineers.map((e) => [e.id, `${e.name}${e.employee_id ? ` (${e.employee_id})` : ''}`]) },
        { k: 'operator_rep', label: 'Operator representative', list: 'dlOp' }, { k: 'contractor_rep', label: 'Contractor representative', list: 'dlCo' },
        { k: 'activity', label: 'Current activity', type: 'select', options: [...(st.s2.activity && !L.activities.includes(st.s2.activity) ? [...L.activities, st.s2.activity] : L.activities), ['__new', '+ Add your own activity…']] },
        { k: 'md_m', label: 'MD', type: 'number', q: 'depth' }, { k: 'tvd_m', label: 'TVD', type: 'number', q: 'depth' },
        { k: 'inc_deg', label: 'Inclination', type: 'number', q: 'angle' }, { k: 'azi_deg', label: 'Azimuth', type: 'number', q: 'angle' },
        { k: 'interval_id', label: 'Interval (approved mud programme)', type: 'select', options: L.intervals.map((i) => [i.id, i.label]) },
        { k: 'formation', label: 'Formation', type: 'select', options: L.formations.map((f) => f.name) },
        { k: 'npt_hours', label: 'NPT hours', type: 'number', q: 'time_hours' },
      ], st.s2)}<div id="c21"></div></div>
      <datalist id="dlOp">${[...new Set(L.reps.map((r) => r.o).filter(Boolean))].map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <datalist id="dlCo">${[...new Set(L.reps.map((r) => r.c).filter(Boolean))].map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      ${!L.intervals.length ? '<p class="hint">No approved mud programme intervals for this well yet (Well programme → Approved mud programme).</p>' : ''}
      ${!L.formations.length ? '<p class="hint">No formations for this well yet (Well programme → Formation database).</p>' : ''}
      <section id="wsPanel" class="ws-panel"></section>`;
      bind($('#wi'), st.s2);
      // Build 82: an activity not in the list, typed by the user: kept on the report and offered on the next reports.
      const actSel = $('[data-k="activity"]', body);
      let actPrev = st.s2.activity || '';
      actSel.addEventListener('change', () => {
        if (actSel.value !== '__new') { actPrev = actSel.value; return; }
        st.s2.activity = actPrev || null;
        const fld0 = actSel.closest('.field');
        const box = document.createElement('span'); box.className = 'act-new'; box.style.cssText = 'display:flex;gap:4px;align-items:center';
        box.innerHTML = '<input data-actnew placeholder="Type the activity" style="flex:1;min-width:0"><button class="btn sm" type="button" data-actok title="Add this activity">Add</button><button class="x" type="button" data-actx title="Back to the list">×</button>';
        actSel.style.display = 'none'; fld0.appendChild(box);
        const inp = $('[data-actnew]', box); inp.focus();
        const back = () => { box.remove(); actSel.style.display = ''; actSel.value = actPrev; };
        const ok = () => {
          const v = inp.value.trim().replace(/\s+/g, ' ');
          if (!v) { toast('Type the activity first', true); inp.focus(); return; }
          const same = L.activities.find((x) => x.toLowerCase() === v.toLowerCase());
          if (!same) L.activities.push(v);
          st.s2.activity = same || v; actPrev = st.s2.activity;
          changed(); tabs['2.1'](); renderCalc();
          toast(same ? `"${same}" is already in the list: chosen.` : `"${v}" added to the Current activity list.`);
        };
        $('[data-actok]', box).onclick = ok; $('[data-actx]', box).onclick = back;
        inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } if (e.key === 'Escape') back(); };
      });
      // The MD of 1.0 is the current / end MD of the open hole (3.0); its TVD is shown there too.
      $('[data-k="md_m"]', body).addEventListener('change', () => { st.openhole.end_md_m = st.s2.md_m ?? null; });
      $('[data-k="interval_id"]', body).addEventListener('change', (e) => { const it = L.intervals.find((x) => String(x.id) === e.target.value); st.s2.interval_label = it ? it.label : null; });
      // Build 96: the well profile schematic, with or without the BHA; drawn again after each change of this section.
      const drawWell = wellSchematicPanel($('#wsPanel'), { st, lookups: L, well: data.well ? data.well.name : '', sub: `Daily report #${data.report.report_no} · ${data.report.report_date}`,
        fileTag: `${data.well ? data.well.name : ''}-report-${data.report.report_no}`, bitAt, isOut, open: (k) => openTab(k) });
      // Formation at the current MD from the formation tops.
      renderCalc = () => {
        if (!$('#c21')) return;
        drawWell();
        const f = L.formations.filter((x) => st.s2.md_m !== null && st.s2.md_m !== undefined && x.top_md_m <= st.s2.md_m).pop();
        $('#c21').innerHTML = `${calcBox('Drilled since last report', esc(check.calc.drilled_m === null ? '–' : fmtQ(check.calc.drilled_m, 'depth', 1)))}${calcBox('Previous report MD', esc(data.prev ? fmtQ(data.prev.md_m, 'depth', 1) : '–'))}${f ? calcBox('Formation at this MD (tops)', esc(f.name)) : ''}`;
      };
    },
    '2.2': () => {
      const master = [];
      const draw = async () => {
        const progHole = (c) => { const h = L.holeSizes.find((x) => x.casing_size_mm && Math.abs(x.casing_size_mm - (c.od_mm || 0)) < 1); return h ? h.hole_size_mm : null; };
        body.innerHTML = `${secHead('2.2')}<div class="checks"><table class="edit compact cas-t"><thead><tr><th>#</th><th>Description</th><th class="num">${uh('OD', 'length')}</th><th class="num">${uh('Weight', 'linear_weight')}</th><th class="num">${uh('ID', 'length')}</th><th>Grade</th><th class="num">${uh('Top MD', 'depth')}</th><th class="num">${uh('Shoe MD', 'depth')}</th><th class="num">${uh('Length', 'depth')}</th><th>Liner</th><th class="cem-h">Cemented</th><th class="num cem-h">${uh('Top of cement', 'depth')}</th><th class="num cem-h">${uh('Hole size', 'hole_size')}</th><th class="num cem-h">${uh('Cement volume', 'volume')}</th><th></th></tr></thead>
          <tbody>${st.casing.map((c, i) => `<tr data-i="${i}"><td>${i + 1}</td><td>${esc(c.description)}</td><td class="num">${esc(dv(c.od_mm, 'length', 3))}</td><td class="num">${esc(dv(c.weight_kgm, 'linear_weight', 1))}</td><td class="num">${esc(dv(c.id_mm, 'length', 3))}</td><td>${esc(c.grade || '')}</td>
            <td class="num"><input data-ck="top_md_m" data-q="depth" type="number" step="any" style="width:90px" value="${esc(dn(c.top_md_m, 'depth'))}"></td>
            <td class="num"><input data-ck="shoe_md_m" data-q="depth" type="number" step="any" style="width:90px" value="${esc(dn(c.shoe_md_m, 'depth'))}"></td>
            <td class="num calc">${esc(c.shoe_md_m !== null && c.shoe_md_m !== undefined && c.top_md_m !== null && c.top_md_m !== undefined ? dv(c.shoe_md_m - c.top_md_m, 'depth', 1) : '')}</td>
            <td style="text-align:center"><input type="checkbox" data-ck="liner" style="width:auto" ${c.liner ? 'checked' : ''}></td>
            <td class="cem-c"><select data-ck="cemented" class="cem-sel ${c.cemented ? 'yes' : 'no'}" title="Is this string cemented?"><option value="0" ${c.cemented ? '' : 'selected'}>No</option><option value="1" ${c.cemented ? 'selected' : ''}>Yes</option></select></td>
            <td class="num cem-c">${c.cemented ? `<input data-ck="toc_md_m" data-q="depth" type="number" step="any" style="width:90px" value="${esc(dn(c.toc_md_m, 'depth'))}" placeholder="${esc(dn(c.top_md_m ?? 0, 'depth'))}" title="Top of cement (blank: the top of the string)">` : ''}</td>
            <td class="num cem-c">${c.cemented ? `<input data-ck="hole_mm" data-q="hole_size" type="number" step="any" style="width:80px" value="${esc(dn(c.hole_mm, 'hole_size'))}" placeholder="${esc(progHole(c) ? dn(progHole(c), 'hole_size') : '')}" title="Hole size the casing was run in (blank: from the drilling programme)">` : ''}</td>
            <td class="num calc cem-c" data-cemv="${i}"></td><td><button class="x" data-rm="${i}">×</button></td></tr>`).join('') || `<tr><td colspan="15" class="empty">No casing on this report yet.</td></tr>`}</tbody>
          <tfoot id="cemFoot"></tfoot></table></div>
          <div class="toolbar" style="margin-top:8px"><button class="btn" id="addCas">+ Add new casing</button>${L.holeSizes.some((h) => h.casing_size_mm) ? '<span class="muted">Shoe depths can come from the approved drilling programme: pick the casing and the shoe is suggested.</span>' : ''}</div>
          <p class="hint">Cemented: the annulus between the casing and the open hole it was run in (or the casing outside it, where the top of cement is inside it), from the top of cement to the shoe, is filled with cement: annular volume = π/4 × (hole size² − casing OD²) × length. It is shown in 13.0 Daily transaction and 3.1 Well profile as cement behind casing. Not cemented: the annulus is left as it is.</p>`;
        $$('[data-ck]', body).forEach((el) => { el.onchange = () => {
          const c = st.casing[Number(el.closest('tr').dataset.i)]; const k = el.dataset.ck;
          if (k === 'cemented') { c.cemented = el.value === '1'; if (c.cemented && (c.hole_mm === null || c.hole_mm === undefined)) c.hole_mm = progHole(c); }
          else c[k] = el.type === 'checkbox' ? el.checked : cv(el.value, el.dataset.q || 'depth');
          changed(); draw();
        }; });
        // Cement volume of each cemented string, from the 14.0 calculation.
        checkFluids().then(() => {
          const o = (flCheck && flCheck.other) || { cement: [] };
          for (const r of o.cement || []) { const td = $(`[data-cemv="${r.ix}"]`, body); if (td) { td.textContent = dv(r.volume_m3, 'volume', 2); td.title = `open-hole annulus ${dv(r.open_m3, 'volume', 2)} · cased annulus ${dv(r.cased_m3, 'volume', 2)} ${ul('volume')}`; } }
          const f = $('#cemFoot', body);
          if (f && (o.cement || []).length) f.innerHTML = `<tr><td colspan="13" style="text-align:right"><b>Cement behind casing</b> <span class="muted small">(shown in 13.0 Daily transaction)</span></td><td class="num close"><b>${esc(dv(o.cement_m3, 'volume', 2))}</b></td><td></td></tr>`;
        });
        $$('[data-rm]', body).forEach((b) => { b.onclick = () => { if (!askDelete(`casing ${st.casing[Number(b.dataset.rm)].description || ''}`)) return; st.casing.splice(Number(b.dataset.rm), 1); changed(); draw(); }; });
        $('#addCas').onclick = () => addCasing();
      };
      // Add New Casing: search the Casing Master, pick, then top and shoe depth.
      const addCasing = async () => {
        let q = '';
        const m = openModal({ title: 'Add casing from the Casing Master', size: 'medium', body: '<input id="cq" placeholder="Search size, weight, grade or description"><div id="cl" style="margin-top:8px"></div>', buttons: [{ label: 'Close' }] });
        const list = async () => {
          const rows = await call('listCasingMaster', { search: q });
          $('#cl', m.body).innerHTML = rows.length ? dataTable([{ k: 'description', label: 'Description' }, { k: 'od_mm', label: 'OD', q: 'length', d: 3 }, { k: 'weight_kgm', label: 'Weight', q: 'linear_weight', d: 1 }, { k: 'id_mm', label: 'ID', q: 'length', d: 3 }, { k: 'grade', label: 'Grade' }],
            rows, { cls: 'data compact', rowAttr: (r) => `class="clickable" data-pick="${r.id}"` }) : '<div class="empty">Nothing found. Add casing in Stage 2 → Casing Master (the API 5CT sizes can be added there in one step).</div>';
          $$('[data-pick]', m.body).forEach((tr) => { tr.onclick = () => {
            const c = rows.find((x) => x.id === Number(tr.dataset.pick));
            const prog = L.holeSizes.find((h) => h.casing_size_mm && Math.abs(h.casing_size_mm - c.od_mm) < 1);
            st.casing.push({ casing_master_id: c.id, description: c.description, od_mm: c.od_mm, weight_kgm: c.weight_kgm, id_mm: c.id_mm, grade: c.grade, top_md_m: 0, shoe_md_m: prog ? prog.td_md_m : null, liner: false });
            st.casing.sort((a, b) => (b.od_mm || 0) - (a.od_mm || 0));
            m.close(); changed(); draw();
          }; });
        };
        $('#cq', m.body).oninput = (e) => { q = e.target.value; list(); };
        list();
      };
      void master;
      draw();
      renderCalc = () => {};
    },
    '2.3': () => {
      const holes = L.holeSizes;
      body.innerHTML = `${secHead('2.3')}<div class="formrow" id="oh">${fields([
        { k: 'hole_size_mm', label: 'Hole size', type: 'number', q: 'hole_size' },
        { k: 'start_md_m', label: 'Section start MD', type: 'number', q: 'depth' }, { k: 'end_md_m', label: 'Current / end MD (from 1.0)', type: 'number', q: 'depth' },
        { k: 'washout_pct', label: 'Washout', type: 'number', q: 'percent' },
      ], st.openhole)}${calcBox(`Current / end TVD (from 1.0) (${ul('depth')})`, esc(st.s2.tvd_m === null || st.s2.tvd_m === undefined ? '–' : dv(st.s2.tvd_m, 'depth', 1)))}<div id="c23" style="display:contents"></div></div>
      ${holes.length ? `<div class="toolbar"><span class="muted">From the drilling programme:</span>${holes.map((h, i) => `<button class="btn sm" data-h="${i}">${esc(h.label)} · ${esc(fmtQ(h.hole_size_mm, 'hole_size'))}</button>`).join('')}</div>` : ''}
      <div class="toolbar"><button class="btn sm" id="fromShoe">Start at the last casing shoe</button><button class="btn sm" id="toMd">End at the report MD</button></div>
      <p class="hint">Volume = π/4 × hole size² × interval length; with washout, the volume is increased by the washout percentage.</p>`;
      bind($('#oh'), st.openhole);
      $$('[data-h]', body).forEach((b) => { b.onclick = () => { const h = holes[Number(b.dataset.h)]; st.openhole.hole_size_mm = h.hole_size_mm; changed(); tabs['2.3'](); }; });
      $('#fromShoe').onclick = () => { st.openhole.start_md_m = check.calc.last_shoe_m; changed(); tabs['2.3'](); };
      $('#toMd').onclick = () => { st.openhole.end_md_m = st.s2.md_m; changed(); tabs['2.3'](); };
      renderCalc = () => { $('#c23').innerHTML = `${calcBox('Interval length', esc(fmtQ(check.calc.oh_length_m, 'depth', 1)))}${calcBox('Open hole volume', esc(fmtQ(check.calc.oh_volume_m3, 'volume', 1)))}${calcBox('Volume with washout', esc(fmtQ(check.calc.oh_volume_washout_m3, 'volume', 1)))}`; };
      body.insertAdjacentHTML('beforeend', '<div class="toolbar"><button class="btn" id="goWp" type="button">3.1 Well profile: cased and open hole schematic →</button></div>');
      $('#goWp').onclick = () => openTab('wp');
    },
    // 3.1 Well profile: drawing of the cased and open hole, fluids other than mud over depth intervals.
    wp: async () => {
      renderCalc = () => {};
      await checkFluids();
      wellProfileTab(body, {
        st, lookups: L, head: secHead('wp', '<span class="muted sec-sub">from 1.0 MD, 2.0 Cased hole, 3.0 Open hole and 5.0 BHA, as typed</span>'),
        title: `${data.well ? data.well.name : ''} · report #${data.report.report_no} · ${data.report.report_date}`,
        check: () => flCheck, refresh: async () => { await checkFluids(); showCheck(); }, changed: () => changed(), open: (k) => openTab(k),
      });
    },
    '2.4': () => {
      const drawNoz = () => `<table class="edit compact" style="max-width:360px"><thead><tr><th class="num">Count</th><th class="num">Size (1/32")</th><th></th></tr></thead><tbody>${st.bit.nozzles.map((z, i) => `<tr data-z="${i}"><td class="num"><input data-zk="count" type="number" step="1" style="width:70px" value="${esc(z.count ?? '')}"></td><td class="num"><input data-zk="size_32nd" type="number" step="1" style="width:70px" value="${esc(z.size_32nd ?? '')}"></td><td><button class="x" data-zrm="${i}">×</button></td></tr>`).join('')}</tbody></table><button class="btn sm" id="addZ" style="margin-top:6px">+ Nozzle size</button>`;
      body.innerHTML = `${secHead('2.4')}<div class="formrow" id="bt">${fields([
        { k: 'bit_no', label: 'Bit no.' }, { k: 'manufacturer', label: 'Manufacturer' }, { k: 'bit_type', label: 'Type', type: 'select', options: ['PDC', 'Tricone (milled tooth)', 'Tricone (insert)', 'Hybrid', 'Impregnated', 'Core head', 'Other'] },
        { k: 'iadc_code', label: 'IADC code' }, { k: 'serial_no', label: 'Serial no.' }, { k: 'size_mm', label: 'Size', type: 'number', q: 'hole_size' },
        { k: 'hours', label: 'Bit hours', type: 'number', q: 'time_hours' }, { k: 'dull_grade', label: 'Dull grade (IADC)' },
      ], st.bit)}<div id="btd" style="display:contents">${fields([{ k: 'bit_depth_m', label: 'Bit depth', type: 'number', q: 'depth', ro: isOut(), help: isOut() ? 'Out of the hole (5.0 BHA): the bit is at surface.' : 'Type the depth of the bit. Blank = the MD of 1.0 (bit on bottom). The same bit depth is in 5.0 BHA.' }], st.s2)}</div>
      <div class="field"><label>Drilled depth <span class="u">(${esc(ul('depth'))})</span></label><div class="calc" id="btDrill">${esc(st.s2.md_m === null || st.s2.md_m === undefined ? '–' : dv(st.s2.md_m, 'depth', 1))}</div><div class="hint">Filled in: the MD of 1.0 Well information.</div></div><div id="c24" style="display:contents"></div></div><h3>Nozzles</h3><div id="noz">${drawNoz()}</div>
      <p class="hint">TFA = sum of π/4 × (n/32 in)² over every nozzle.</p>`;
      bind($('#bt'), st.bit);
      bind($('#btd'), st.s2);
      { const bd = $('[data-k="bit_depth_m"]', body); if (bd) bd.placeholder = st.s2.md_m === null || st.s2.md_m === undefined ? '' : `MD ${dv(st.s2.md_m, 'depth', 1)}`; }
      const bindNoz = () => {
        $$('[data-zk]', body).forEach((el) => { el.onchange = () => { st.bit.nozzles[Number(el.closest('tr').dataset.z)][el.dataset.zk] = el.value === '' ? null : Number(el.value); changed(); }; });
        $$('[data-zrm]', body).forEach((b) => { b.onclick = () => { if (!askDelete('this nozzle line')) return; st.bit.nozzles.splice(Number(b.dataset.zrm), 1); $('#noz').innerHTML = drawNoz(); bindNoz(); changed(); }; });
        $('#addZ').onclick = () => { st.bit.nozzles.push({ count: null, size_32nd: null }); $('#noz').innerHTML = drawNoz(); bindNoz(); };
      };
      bindNoz();
      renderCalc = () => { $('#c24').innerHTML = calcBox('Total flow area (TFA)', esc(check.calc.tfa_mm2 ? fmtQ(check.calc.tfa_mm2, 'area', 3) : '–')); };
    },
    '2.5': async () => {
      const bhas = await call('listBhas', { wellId: data.report.well_id });
      const out = isOut();
      const bha = st.s2.bha_id ? await call('getBha', st.s2.bha_id, { bitDepthM: out ? st.s2.md_m : st.s2.bit_depth_m ?? st.s2.md_m }) : null;
      st.bha = bha;
      // A draft BHA is edited right here; the changes are saved with the report (Save report).
      const editable = !!bha && can('edit');
      if (st.bhaEdit && (!bha || st.bhaEdit.id !== bha.id)) st.bhaEdit = null;
      if (editable && !st.bhaEdit) st.bhaEdit = { ...bha, comps: bha.components.map((c) => ({ ...c })), dirty: false };
      const ed = editable ? st.bhaEdit : null;
      body.innerHTML = `${secHead('2.5', '<span class="muted sec-sub">the BHA and drill string of this report</span>')}<div class="formrow" id="ds">${fields([
        { k: 'bha_id', label: 'BHA on this report', type: 'select', options: bhas.map((b) => [b.id, `${b.bha_no ? `#${b.bha_no} ` : ''}${b.name} (${b.status})`]), cls: 'wide' },
        { k: 'bit_depth_m', label: out ? 'Bit depth (out of the hole)' : 'Bit depth (blank = MD)', type: 'number', q: 'depth', ro: out },
      ], st.s2)}</div>
      <div class="pooh ${out ? 'out' : ''}" id="pooh">${out
        ? `<div><b>Out of the hole.</b> The BHA and drill string are pulled out to surface: nothing is in the hole. The hole volume (13.0) is the hole capacity, all mud (no pipe displacement or string capacity); the tanks fill the hole by the steel pulled out. Hydraulics (16.0) and the bottoms up are not worked out.</div>${can('edit') ? '<button class="btn primary" id="rihBtn">Run in hole</button>' : ''}`
        : `<div>${st.s2.bha_id ? 'The BHA and drill string are in the hole, the bit at the bit depth.' : 'No BHA on this report.'} When they are pulled out to surface, mark it here: the hole volume and the volumes in the tanks follow.</div>${can('edit') ? '<button class="btn" id="poohBtn">Pulled out of hole</button>' : ''}`}</div>
      <div class="toolbar">${can('edit') ? '<button class="btn" id="newBha">+ New BHA</button><button class="btn" id="cpBha">Copy a saved BHA</button><button class="btn" id="impT">Import BHA from Excel, PDF or picture</button>' : ''}<button class="btn" id="tplB">Download template</button>${bha ? '<button class="btn" id="edBha">Open BHA (schematic, approve)</button>' : ''}</div>
      ${bha ? `<div style="margin:8px 0">${pill(bha.status)} ${bha.source ? `<span class="tag">${esc(bha.source)}</span>` : ''} ${ed ? `<span class="muted">${bha.status === 'Approved' ? 'Approved, and can still be changed' : 'Draft'}: add components from the database below, or type them in; the changes are saved with the report.${ed.dirty ? ' <b>Not saved yet.</b>' : ''}</span>` : ''}</div><div id="dsGrid"></div><div id="dsKpi"></div>`
        : '<div class="empty">No BHA on this report. Pick one above, start a new one, copy a saved one, or import a BHA tally.</div>'}
      <details style="margin-top:14px"><summary class="muted">Import from Excel, PDF or picture: how it works, and the import history</summary>
        <div class="formrow" style="margin-top:8px">${fields([{ k: 'bha_name', label: 'Name for the imported BHA', cls: 'wide' }, { k: 'bha_hole', label: 'Hole size (to check ODs)', type: 'number', q: 'hole_size' }], { bha_name: `BHA report #${data.report.report_no}`, bha_hole: st.openhole.hole_size_mm })}</div>
        <ul class="hint" style="line-height:1.7">
          <li>Excel (.xlsx, .xlsm, .csv), PDF tallies with text and pictures (.jpg, .png) of a BHA table with its grid lines (read by OCR) are accepted. BHA reports in their own layout are read directly: each BHA found is offered as a sheet, with pipe joints grouped by size.</li>
          <li>Columns are matched to the Drill String Master fields; you can change the mapping and the unit of each column. Every row is checked before importing.</li>
          <li>The tally can list the string from the bit up or from the top down; it is stored with the bit first. The imported BHA becomes the BHA of this report.</li>
        </ul>
        <h3>Import history</h3><div id="ih"></div></details>`;
      bind($('#ds'), st.s2);
      const confirmLeave = () => !(st.bhaEdit && st.bhaEdit.dirty) || window.confirm('The changes to this BHA are not saved yet. Leave them?\n\nOK drops the changes. Cancel keeps them (then Save report).');
      const bsel = $('[data-k="bha_id"]', body);
      bsel.addEventListener('change', () => { if (!confirmLeave()) { bsel.value = st.bhaEdit.id; st.s2.bha_id = st.bhaEdit.id; return; } st.bhaEdit = null; setTimeout(() => tabs['2.5'](), 50); });
      $('[data-k="bit_depth_m"]', body).addEventListener('change', () => { if (st.s2.bit_depth_m === 0) st.s2.string_out = true; setTimeout(() => tabs['2.5'](), 50); });
      const setOut = (v) => { st.s2.string_out = v; st.s2.bit_depth_m = v ? 0 : null; changed(); recheck(); tabs['2.5'](); toast(v ? 'Out of the hole: nothing in the hole. Save the report.' : 'Run in hole: the bit is at the MD (type the bit depth if it is not on bottom). Save the report.'); };
      if ($('#poohBtn')) $('#poohBtn').onclick = () => setOut(true);
      if ($('#rihBtn')) $('#rihBtn').onclick = () => setOut(false);
      if (bha) {
        const master = await call('listDrillStringMaster', {});
        const kpis = () => {
          const sd = ed ? BHA.stringDepths(ed.comps.filter((c) => !blank(c.description)), out ? st.s2.md_m : st.s2.bit_depth_m ?? st.s2.md_m) : bha.string;
          $('#dsKpi').innerHTML = `<div class="kpis" style="margin-top:8px">${out ? kpi('In the hole', 'Nothing', 'out of the hole') : ''}${kpi('BHA length', esc(fmtQ(sd.bha_length_m, 'depth', 1)))}${out ? '' : `${kpi('Total string length', esc(fmtQ(sd.total_length_m, 'depth', 1)))}${kpi('Top of string', esc(fmtQ(sd.top_md_m, 'depth', 1)), 'zero when the string reaches surface')}`}${kpi('Weight in air', esc(fmtQ(sd.air_weight_kg, 'mass', 0)))}</div>`;
        };
        if (ed) {
          bhaComponentGrid($('#dsGrid'), ed.comps, { master, holeSizeMm: st.openhole.hole_size_mm, bitInfo: () => st.bit, onChange: () => { ed.dirty = true; markDirty(); kpis(); } });
        } else {
          bhaComponentGrid($('#dsGrid'), bha.string.rows.map((r) => ({ ...r })), { readOnly: true, master, holeSizeMm: st.openhole.hole_size_mm });
        }
        kpis();
      }
      const after = async (nid) => { st.bhaEdit = null; if (nid) { st.s2.bha_id = nid; changed(); } tabs['2.5'](); };
      const dlg = (id) => bhaDialog(id, { wellId: data.report.well_id, bitDepthM: out ? st.s2.md_m : st.s2.bit_depth_m ?? st.s2.md_m, casing: st.casing, onDone: after });
      if ($('#newBha')) $('#newBha').onclick = () => { if (confirmLeave()) dlg(null); };
      if ($('#edBha')) $('#edBha').onclick = () => { if (confirmLeave()) dlg(bha.id); };
      if ($('#cpBha')) $('#cpBha').onclick = async () => {
        if (!confirmLeave()) return;
        const [tpl, all] = await Promise.all([call('listBhas', { master: true }), call('listBhas', {})]);
        const rows = [...tpl.map((b) => ({ ...b, where: 'BHA Master' })), ...all.map((b) => ({ ...b, where: b.well_name }))];
        const m = openModal({ title: 'Copy a saved BHA to this well', size: 'medium', body: rows.length ? dataTable([{ k: 'where', label: 'From' }, { k: 'name', label: 'BHA' }, { k: 'components', label: 'Components', num: true }, { k: 'status', label: 'Status' }], rows, { cls: 'data compact', rowAttr: (r) => `class="clickable" data-cp="${r.id}"` }) : '<div class="empty">No saved BHAs yet.</div>', buttons: [{ label: 'Close' }] });
        $$('[data-cp]', m.body).forEach((tr) => { tr.onclick = async () => { const nid = await call('copyBha', Number(tr.dataset.cp), { wellId: data.report.well_id }); m.close(); toast('Copied as a draft for this well'); after(nid); }; });
      };
      $('#tplB').onclick = () => downloadTemplate('bha', data.report.well_id);
      if ($('#impT')) $('#impT').onclick = () => {
        if (!confirmLeave()) return;
        openImport('bha', { wellId: data.report.well_id, title: 'Import BHA tally', options: { report_id: o.id, name: $('[data-k="bha_name"]', body).value, hole_size_mm: cv($('[data-k="bha_hole"]', body).value, 'hole_size') },
          onDone: async (res) => { st.bhaEdit = null; if (res && res.target_id) { st.s2.bha_id = res.target_id; } showCheck(); recheck(); await tabs['2.5'](); } });
      };
      $('#ih').innerHTML = await importHistoryHtml('bha', data.report.well_id);
      bindImportHistory($('#ih'), 'bha', () => tabs['2.5']());
      renderCalc = () => {};
    },
    '2.7': async () => {
      const bha = st.s2.bha_id ? await call('getBha', st.s2.bha_id, { bitDepthM: st.s2.bit_depth_m ?? st.s2.md_m }) : null;
      body.innerHTML = `${secHead('2.7')}${isOut() ? '<div class="notice">The BHA is out of the hole (5.0 BHA). It is drawn as if run to the MD.</div>' : ''}<div id="sch"></div>`;
      if (!bha) { $('#sch').innerHTML = '<div class="empty">No BHA on this report yet (5.0 BHA).</div>'; return; }
      schematicPanel($('#sch'), () => ({ components: bha.components, bitDepthM: isOut() ? st.s2.md_m : st.s2.bit_depth_m ?? st.s2.md_m, title: `${data.well ? data.well.name : ''} · ${bha.name} · report #${data.report.report_no}`, holeSizeMm: st.openhole.hole_size_mm, casing: st.casing }));
      renderCalc = () => {};
    },
    '2.8': () => {
      body.innerHTML = `${secHead('2.8')}<div class="formrow" id="dp">${fields([
        { k: 'wob_min_kn', label: 'WOB min', type: 'number', q: 'force' }, { k: 'wob_max_kn', label: 'WOB max', type: 'number', q: 'force' },
        { k: 'rpm_min', label: 'RPM min', type: 'number', q: 'rotary_speed' }, { k: 'rpm_max', label: 'RPM max', type: 'number', q: 'rotary_speed' },
        { k: 'rop_min_mh', label: 'ROP min', type: 'number', q: 'rop' }, { k: 'rop_max_mh', label: 'ROP max', type: 'number', q: 'rop' },
        { k: 'pump_pressure_kpa', label: 'Pump pressure (standpipe)', type: 'number', q: 'pressure' },
        { k: 'rot_weight_kn', label: 'Rotating weight', type: 'number', q: 'force' }, { k: 'so_weight_kn', label: 'Slack-off weight', type: 'number', q: 'force' },
        { k: 'pu_weight_kn', label: 'Pick-up weight', type: 'number', q: 'force' },
        { k: 'torque_on_knm', label: 'Drilling torque (on bottom)', type: 'number', q: 'torque' }, { k: 'torque_off_knm', label: 'Off-bottom torque', type: 'number', q: 'torque' },
        { k: 'drilling_hours', label: 'Drilling hours (if no time distribution)', type: 'number', q: 'time_hours' },
      ], st.s2)}<div id="c28" style="display:contents"></div></div>
      <p class="hint">Average ROP = depth drilled since the previous report ÷ drilling hours (Drilling and Sliding rows of the time distribution). Pump pressure: the standpipe pressure while drilling; 16.0 Hydraulics compares it with the total pressure loss worked out, and the DMR shows it.</p>`;
      bind($('#dp'), st.s2);
      renderCalc = () => { $('#c28').innerHTML = `${calcBox('Depth drilled', esc(fmtQ(check.calc.drilled_m, 'depth', 1)))}${calcBox('Drilling hours', esc(fmtQ(check.calc.drilling_hours || st.s2.drilling_hours, 'time_hours', 2)))}${calcBox('Average ROP', esc(fmtQ(check.calc.avg_rop_mh, 'rop', 1)))}`; };
    },
    '2.9': () => {
      const draw = () => {
        body.innerHTML = `${secHead('2.9')}<table class="edit compact" id="tdT"><thead><tr><th class="num">Hours</th><th>Activity</th><th>Description</th><th>NPT</th><th></th></tr></thead>
          <tbody>${st.time.map((t, i) => `<tr data-i="${i}"><td class="num"><input data-tk="hours" type="number" step="0.25" min="0" max="24" style="width:90px" placeholder="h" value="${esc(t.hours !== null && t.hours !== undefined ? +Number(t.hours).toFixed(4) : '')}"></td>
            <td>${t.newCat ? `<span class="act-new"><input data-tnew="${i}" placeholder="Type the activity" style="width:170px" value="${esc(t.category || '')}"><button class="btn sm" data-tok="${i}" type="button" title="Add this activity">Add</button><button class="x" data-tcancel="${i}" type="button" title="Back to the list">×</button></span>`
              : `<select data-tk="category">${opt(L.timeCategories.includes(t.category) || !t.category ? L.timeCategories : [...L.timeCategories, t.category], t.category, { blankLabel: '' })}<option value="__new">+ Add an activity not in the list…</option></select>`}</td><td><input data-tk="description" style="min-width:260px" value="${esc(t.description || '')}"></td>
            <td style="text-align:center"><input type="checkbox" data-tk="npt" style="width:auto" ${t.npt ? 'checked' : ''}></td><td><button class="x" data-rm="${i}">×</button></td></tr>`).join('')}</tbody></table>
          <div class="toolbar" style="margin-top:8px"><button class="btn sm" id="addT">+ Add row</button><span class="spacer"></span><span id="tsum"></span></div>`;
        // An activity not in the list: typed once, then offered in the list (and on the next reports of the well).
        const commitNew = (i) => {
          const t = st.time[i]; const el = $(`[data-tnew="${i}"]`, body);
          const v = el ? el.value.trim().replace(/\s+/g, ' ') : '';
          if (!v) { toast('Type the activity first', true); return; }
          const same = L.timeCategories.find((x) => x.toLowerCase() === v.toLowerCase());
          t.category = same || v; delete t.newCat;
          if (!same) L.timeCategories.push(v);
          changed(); draw();
        };
        $$('[data-tok]', body).forEach((b) => { b.onclick = () => commitNew(Number(b.dataset.tok)); });
        // Typed text counts at once (saving without pressing Add keeps it).
        $$('[data-tnew]', body).forEach((el) => { el.oninput = () => { st.time[Number(el.dataset.tnew)].category = el.value.trim().replace(/\s+/g, ' '); changed(); }; });
        $$('[data-tnew]', body).forEach((el) => { el.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); commitNew(Number(el.dataset.tnew)); } if (e.key === 'Escape') { const t = st.time[Number(el.dataset.tnew)]; delete t.newCat; t.category = t.prevCat || ''; draw(); } }; });
        $$('[data-tcancel]', body).forEach((b) => { b.onclick = () => { const t = st.time[Number(b.dataset.tcancel)]; delete t.newCat; t.category = t.prevCat || ''; draw(); }; });
        $$('[data-tk]', body).forEach((el) => { el.onchange = () => {
          const t = st.time[Number(el.closest('tr').dataset.i)];
          const k = el.dataset.tk;
          if (k === 'category' && el.value === '__new') { t.prevCat = t.category || ''; t.category = ''; t.newCat = true; draw(); const n = $(`[data-tnew="${el.closest('tr').dataset.i}"]`, body); if (n) n.focus(); return; }
          t[k] = el.type === 'checkbox' ? el.checked : k === 'hours' ? (el.value === '' ? null : Number(el.value)) : el.value;
          // No redraw: a click on + Add row right after typing must not be lost.
          changed(); renderCalc();
        }; });
        $$('[data-rm]', body).forEach((b) => { b.onclick = () => { if (!askDelete('this time row')) return; st.time.splice(Number(b.dataset.rm), 1); changed(); draw(); }; });
        // A new row starts with the hours still missing to make up the day.
        $('#addT').onclick = () => { const used = st.time.reduce((a, t) => a + (Number(t.hours) || 0), 0); const left = Math.round((24 - used) * 100) / 100; st.time.push({ hours: left > 0 ? left : null, category: '', description: '', npt: false }); changed(); draw(); };
        renderCalc();
      };
      renderCalc = () => { if ($('#tsum')) $('#tsum').innerHTML = `Total <b>${(check.calc.time_hours || 0).toFixed(2)} h</b> of 24 · NPT ${(check.calc.npt_from_time || 0).toFixed(2)} h · drilling ${(check.calc.drilling_hours || 0).toFixed(2)} h ${Math.abs((check.calc.time_hours || 0) - 24) < 0.01 ? '<span class="pill s-approved">24 h</span>' : '<span class="pill s-in-progress">not 24 h</span>'}`; };
      draw();
    },
  };
  tabs['2.10'] = async () => {
    // The specification follows the interval of 2.1 (or the report MD) as it is on screen.
    try { spec = await call('getMudSpec', o.id, st.s2.interval_id || null, st.s2.md_m ?? null); } catch (e) { /* keep the last one */ }
    await loadSpec2();
    mudCheck = evalMud(); showCheck();
    const FL = MudCalc.FLUIDS;
    const fname = (f) => (f ? (FL[f.fluid_type] || {}).label || f.fluid_type : '');
    const hasVal = (f) => !!f && (f.checks || []).some((c) => Object.values(c).some((v) => v !== null && v !== undefined && v !== ''));
    // Fluid switch, copy of the previous report, second fluid: above the table of the fluid shown.
    const bar = () => {
      if (mudView === 2 && !md.fluid2) mudView = 1;
      const ro = !can('edit');
      return `<div class="toolbar mud-fluids" style="margin:4px 0 8px;gap:8px;flex-wrap:wrap">
        <div class="seg" style="margin:0"><button type="button" data-mf="1" class="${mudView === 1 ? 'on' : ''}">Fluid 1 · ${esc(fname(md))}</button>${md.fluid2 ? `<button type="button" data-mf="2" class="${mudView === 2 ? 'on' : ''}">Fluid 2 · ${esc(fname(md.fluid2))}</button>` : ''}</div>
        ${ro ? '' : `${md.fluid2 ? (mudView === 2 ? '<button class="btn sm danger" type="button" id="mudRm2">Remove the second fluid</button>' : '') : '<button class="btn sm" type="button" id="mudAdd2" title="Report the properties of a second fluid on this report, for example WBM beside OBM">+ Add a second fluid</button>'}
          <span class="spacer"></span><button class="btn sm primary" type="button" id="mudPrev" title="Copy the mud properties of the previous report into this report, to review and change before saving">⧉ Copy previous day's mud properties</button>`}</div>
        ${mudView === 2 ? '<div class="muted small" style="margin:-4px 0 8px">Second fluid of this report: its own fluid type, settings and checks, compared with the mud programme interval chosen below (blank: the interval of its fluid type). It is saved with the report and printed on the DMR.</div>' : ''}`;
    };
    const bindBar = () => {
      $$('[data-mf]', body).forEach((b) => { b.onclick = () => { mudView = Number(b.dataset.mf); draw(); }; });
      if ($('#mudAdd2', body)) $('#mudAdd2', body).onclick = async () => {
        const ft = md.fluid_type === 'WBM' ? 'OBM' : 'WBM';
        md.fluid2 = { fluid_type: ft, salt_type: ft === 'WBM' ? 'NaCl' : 'CaCl2', weighting: 'weighted', base_sg: MudCalc.DEFAULTS.base_sg[ft], lgs_sg: MudCalc.DEFAULTS.lgs_sg, hgs_sg: MudCalc.DEFAULTS.hgs_sg, rheo_model: md.rheo_model || 'bingham', interval_id: null, checks: [{}], extra: [] };
        mudView = 2; markDirty(); await loadSpec2(); mudCheck = evalMud(); showCheck(); draw();
      };
      if ($('#mudRm2', body)) $('#mudRm2', body).onclick = () => {
        if (!askDelete(`the second fluid (${fname(md.fluid2)}) and its ${md.fluid2.checks.length} check${md.fluid2.checks.length === 1 ? '' : 's'} from this report`)) return;
        md.fluid2 = null; mudView = 1; markDirty(); mudCheck = evalMud(); showCheck(); draw();
      };
      if ($('#mudPrev', body)) $('#mudPrev', body).onclick = async () => {
        const p = await call('previousReportMud', o.id);
        if (!p) { toast('There is no earlier report of this well with mud properties.', true); return; }
        if ((hasVal(md) || hasVal(md.fluid2)) && !window.confirm(`Replace the mud properties on this report with those of report #${p.report_no} (${p.report_date})?\n\nThe values come in for you to review and change; nothing is saved until you save the report.`)) return;
        const take = (dst, src) => { for (const k of ['fluid_type', 'salt_type', 'weighting', 'base_sg', 'lgs_sg', 'hgs_sg', 'rheo_model', 'caco3_on', 'caco3_sg', 'caco3_mode']) dst[k] = src[k]; dst.checks = src.checks.map((c) => ({ ...c })); dst.extra = (src.extra || []).map((x) => ({ ...x, values: [...(x.values || [])] })); if (!dst.checks.length) dst.checks.push({}); return dst; };
        take(md, p);
        if (p.fluid2) { md.fluid2 = take({}, p.fluid2); md.fluid2.interval_id = p.fluid2.interval_id || null; }
        markDirty(); await loadSpec2(); mudCheck = evalMud(); showCheck(); draw();
        toast(`Mud properties of report #${p.report_no} copied: review the values, change what is different today, then save.`);
      };
    };
    // The fluid shown: its checks and their figures (fluid 2 has no mud programme specification).
    const cur = () => (mudView === 2 && md.fluid2 ? md.fluid2 : md);
    const curCheck = () => (mudView === 2 && md.fluid2 ? { calc: (mudCheck.fluid2 && mudCheck.fluid2.calc) || [] } : mudCheck);
    const draw = () => { mudTab(body, cur(), {
      bar, fluidNo: mudView,
      getCheck: curCheck,
      spec: () => (mudView === 2 ? spec2Now() : specNow()),
      intervalId: () => (mudView === 2 ? md.fluid2.interval_id : st.s2.interval_id),
      setInterval: async (id) => {
        if (mudView === 2 && md.fluid2) {
          md.fluid2.interval_id = id ? Number(id) : null;
          markDirty(); await loadSpec2(); mudCheck = evalMud(); showCheck(); draw();
          return;
        }
        const it = L.intervals.find((x) => String(x.id) === String(id));
        st.s2.interval_id = it ? it.id : null; st.s2.interval_label = it ? it.label : null;
        markDirty(); recheck();
        spec = await call('getMudSpec', o.id, st.s2.interval_id, st.s2.md_m ?? null);
        mudCheck = evalMud(); showCheck(); draw();
      },
      changed: async (full) => { markDirty(); if (full && mudView === 2) await loadSpec2(); mudCheck = evalMud(); showCheck(); if (full) draw(); },
    }); bindBar(); };
    draw();
  };
  tabs['2.11'] = () => {
    renderCalc = () => {};
    pumpsTab(body, pu, {
      getCheck: () => pumpCheck,
      changed: async () => {
        markDirty();
        try { pumpCheck = await call('validateReportPumps', o.id, pumpPayload(), { fromConfig: pu.refresh }); } catch (e) { /* shown */ }
        showCheck(); pumpsRefresh(body, pumpCheck);
      },
      refresh: async () => {
        const fresh = await call('getReportPumps', o.id, { fromConfig: true });
        const spm = new Map(pu.pumps.map((p) => [p.pump_id, p.spm]));
        pu.pumps = fresh.pumps.map((p) => ({ ...p, spm: spm.has(p.pump_id) ? spm.get(p.pump_id) : null }));
        pu.refresh = true; pu.config_changed = false;
        pumpCheck = await call('validateReportPumps', o.id, pumpPayload(), { fromConfig: true });
        markDirty(); showCheck(); tabs['2.11']();
      },
      usePrev: async () => {
        pu.pumps.forEach((p) => { const v = pu.prev && pu.prev.spm[p.pump_id]; if (v !== undefined && v !== null) p.spm = v; });
        markDirty();
        pumpCheck = await call('validateReportPumps', o.id, pumpPayload(), { fromConfig: pu.refresh });
        showCheck(); tabs['2.11']();
      },
    });
  };
  const revalSolids = async () => { try { solidsCheck = await call('validateReportSolids', o.id, solidsPayload(), { flowM3min: flowNow() }); } catch (e) { /* shown */ } showCheck(); };
  tabs['2.12'] = async () => {
    renderCalc = () => {};
    await revalSolids();
    solidsTab(body, so, {
      getCheck: () => solidsCheck,
      changed: async () => { markDirty(); await revalSolids(); solidsRefresh(body, so, solidsCheck); },
      refresh: async () => {
        const fresh = await call('getReportSolids', o.id, { fromConfig: true });
        const keep = (list, id) => new Map(list.map((u) => [u[id], u]));
        const ks = keep(so.shakers, 'shaker_id'); const ke = keep(so.equipment, 'equip_id');
        const carry = (u, old) => (old ? { ...u, hours: old.hours, ooc_pct: old.ooc_pct, retort: old.retort || null, uf_kgm3: old.uf_kgm3, of_kgm3: old.of_kgm3, screens: old.screens && old.screens.length ? old.screens : u.screens } : u);
        so.shakers = fresh.shakers.map((u) => carry(u, ks.get(u.shaker_id)));
        so.equipment = fresh.equipment.map((u) => carry(u, ke.get(u.equip_id)));
        so.fromConfig = true; so.config_changed = false;
        markDirty(); await tabs['2.12']();
      },
    });
  };
  // 13.0 Daily transaction: the drop-down, the choices of a volume transaction or an adjustment, and everything entered
  // today. txTab: the part shown last (products 2.13 or fluids 2.14).
  let txTab = tab === '2.14' ? '2.14' : '2.13';
  const txLast = {};
  const txCount = (sec, sub) => (sec === '2.13' ? iv.tx.filter((t) => t.tx_type === sub).length : sub === 'mix' ? iv.mixes.length : sub === 'conv' ? (fl.conv ? 1 : 0) : sub === 'empty' ? 0 : fl.tx.filter((t) => t.tx_type === sub).length);
  const txOpen = async (sec, sub) => { goHide(); if (sec === '2.13') iv.sub = sub; else fl.sub = sub; await openTab(sec); };
  const txToday = () => {
    const locs = (flCheck && (flCheck.tanks || flCheck.locations)) || [];
    const V = (m3) => (Number.isFinite(Number(m3)) && m3 !== null ? `${dv(m3, 'volume', 2) || '0'} ${ul('volume')}` : '–');
    const loc = (k) => (k === 'sys:active' ? 'Active system' : k === 'sys:reserve' ? 'Reserve system' : k === 'hole' ? 'the hole' : (locs.find((l) => l.key === String(k)) || {}).name || '…');
    const into = (d, k) => [...new Set((d || []).filter((x) => x[k]).map((x) => loc(x[k])))].join(', ');
    const rows = [];
    iv.tx.forEach((t, i) => {
      const p = (iv.catalog || []).find((x) => x.product_id === Number(t.product_id)); const m = t.mix_id ? iv.mixes.find((x) => x.id === t.mix_id) : null;
      const sg = t.tx_type === 'adjustment' && t.sub_type === 'Damaged' ? '−' : t.tx_type === 'adjustment' && t.sub_type === 'Returned' ? '+' : '';
      rows.push({ sec: '2.13', sub: t.tx_type, i, what: p ? p.name : 'Product not chosen', more: [t.sub_type, m ? m.name : null, t.reference].filter(Boolean).join(' · '), q: t.qty === null || t.qty === undefined ? '–' : `${sg}${Number(t.qty).toLocaleString('en-US', { maximumFractionDigits: 3 })} ${(p || {}).unit || ''}` });
    });
    fl.tx.forEach((t, i) => {
      const f = (fl.fluids || []).find((x) => x.id === Number(t.fluid_id));
      const what = t.tx_type === 'transfer' ? `${loc(t.from_loc)} → ${loc(t.to_loc)}` : t.tx_type === 'receipt' ? `${f ? f.name : t.sub_type || 'Mud'} into ${into(t.dist, 'to_loc') || (t.system === 'reserve' ? 'Reserve system' : 'Active system')}` : t.tx_type === 'adjustment' ? loc(t.to_loc) : `from ${into(t.dist, 'from_loc') || loc(t.from_loc)}`;
      rows.push({ sec: '2.14', sub: t.tx_type, i, what, more: [t.tx_type === 'transfer' ? null : t.sub_type, t.reference].filter(Boolean).join(' · '), q: V(t.volume_m3) });
    });
    iv.mixes.forEach((m) => { const r = ((invCheck && invCheck.mixes) || []).find((x) => x.id === m.id) || {}; rows.push({ sec: '2.14', sub: 'mix', what: m.name, more: r.balanced === false ? 'not balanced yet' : '', q: V(r.mixed_m3 ?? 0) }); });
    if (fl.conv) rows.push({ sec: '2.14', sub: 'conv', what: `${fl.conv.from} → ${fl.conv.to}`, more: '', q: V(((flCheck && flCheck.conv && flCheck.conv.systems) ? Object.values(flCheck.conv.systems) : []).reduce((a, g) => a + (Number(g.new_m3) || 0), 0)) });
    const name = (r) => { const g = txnOf(r.sec, r.sub); const x = g && g[3].find((y) => y[0] === r.sec && y[1] === r.sub); return g ? (x[2] ? (g[0] === 'adj' ? `${g[1]}: ${x[2].toLowerCase()}` : x[2]) : g[1]) : r.sub; };
    const order = (r) => TXN.findIndex((g) => g === txnOf(r.sec, r.sub));
    return rows.map((r) => ({ ...r, name: name(r), o: order(r) })).sort((a, b) => a.o - b.o);
  };
  const drawToday = () => {
    drawBal();
    const el = $('#txToday', body); if (!el) return;
    const rows = txToday(); const ro = !can('edit');
    const cur = [tab, tab === '2.13' ? iv.sub : fl.sub];
    el.innerHTML = `<h3>Entered today <span class="muted small" style="font-weight:400">${rows.length ? `${rows.length} transaction${rows.length > 1 ? 's' : ''} on this report · click one to open it` : ''}</span></h3>
      ${rows.length ? `<div class="checks tx-scroll"><table class="data compact tx-today"><thead><tr><th>#</th><th>Transaction</th><th>Details</th><th class="num">Quantity</th><th></th></tr></thead><tbody>
      ${rows.map((r, n) => `<tr data-txr="${n}" class="${r.sec === cur[0] && r.sub === cur[1] ? 'on' : ''}" title="Open this transaction"><td class="muted">${n + 1}</td><td><b>${esc(r.name)}</b></td><td>${esc(r.what)}${r.more ? ` <span class="muted small">${esc(r.more)}</span>` : ''}</td><td class="num"><b>${esc(r.q)}</b></td><td class="num"><button class="btn sm" type="button">Open</button>${ro || r.i === undefined ? '' : ` <button class="x" type="button" data-txx="${n}" title="Remove this transaction">×</button>`}</td></tr>`).join('')}</tbody></table></div>`
    : '<div class="muted small">Nothing entered on this report yet. Choose a transaction in the list at the top.</div>'}`;
    $$('[data-txr]', el).forEach((tr) => { tr.onclick = async () => {
      const r = rows[Number(tr.dataset.txr)];
      await txOpen(r.sec, r.sub);
      if (r.i !== undefined) goFlash($(r.sec === '2.13' ? `#ivT tr[data-ix="${r.i}"]` : `#flT tr[data-fx="${r.i}"]`, body));
    }; });
    $$('[data-txx]', el).forEach((b) => { b.onclick = async (e) => {
      e.stopPropagation();
      const r = rows[Number(b.dataset.txx)];
      if (!askDelete(`${r.name}: ${r.what}`)) return;
      (r.sec === '2.13' ? iv : fl).tx.splice(r.i, 1);
      markDirty(); await revalInv(); await tabs[tab]();
    }; });
  };
  const drawPick = () => {
    const el = $('#txPick', body); if (!el) return;
    const sub = tab === '2.13' ? iv.sub : fl.sub;
    const g = txnOf(tab, sub);
    if (g) txLast[g[0]] = [tab, sub];
    const n = (x) => x[3].reduce((a, y) => a + txCount(y[0], y[1]), 0);
    el.innerHTML = `<div class="tx-pick"><div class="tx-main"><label for="txSel">Transaction</label>
        <select id="txSel">${g ? '' : '<option value="" selected>Choose a transaction…</option>'}${TXN.map((x) => `<option value="${x[0]}" ${g === x ? 'selected' : ''}>${esc(x[1])}${n(x) ? ` (${n(x)})` : ''}</option>`).join('')}</select>
        ${g && g[3].length > 1 ? `<span class="tx-arrow" aria-hidden="true">›</span><label for="txSub">${g[0] === 'vol' ? 'Which one' : 'What to adjust'}</label>
        <select id="txSub">${g[3].map((x) => { const c = txCount(x[0], x[1]); return `<option value="${x[0]}:${x[1]}" ${x[0] === tab && x[1] === sub ? 'selected' : ''}>${esc(x[2])}${c ? ` (${c})` : ''}</option>`; }).join('')}</select>` : ''}</div>
      <div class="tx-foot"><span class="tx-about">${g ? esc(TXN_ABOUT[`${tab}:${sub}`] || g[2]) : 'Saved mud transactions of the well, with undo'}</span>
        <button class="btn sm ${tab === '2.14' && sub === 'history' ? 'primary' : ''}" type="button" id="txHist" title="Every saved mud transaction of the well, with undo">Transaction history</button></div>
      <div id="txBal"></div></div>`;
    $('#txSel', el).onchange = (e) => { const x = TXN.find((y) => y[0] === e.target.value); if (x) txOpen(...(txLast[x[0]] || x[3][0])); };
    $('#txHist', el).onclick = () => txOpen('2.14', 'history');
    if ($('#txSub', el)) $('#txSub', el).onchange = (e) => txOpen(...e.target.value.split(':'));
    drawBal();
  };
  // Build 94: the volume balance in one line, under the drop-downs of every transaction.
  const drawBal = () => {
    const el = $('#txBal', body); if (!el || !flCheck || !flCheck.balance) return;
    const n = balancePanel(flCheck.balance, flCheck, body._balIssues ? body._balIssues() : []).n;
    el.innerHTML = balanceLine(flCheck, n);
    $('#txBalGo', el).onclick = async () => { fl.showBal = true; if (tab !== '2.14') await openTab('2.14'); else fluidsRefresh(body, fl, flCheck); const p = $('#flBal .bal-panel', body); if (p) p.scrollIntoView({ block: 'center' }); };
  };
  const txMount = () => { drawPick(); drawToday(); };
  let ivTmr;
  // The fluids are checked again after a product change too: treatment products add volume to their pit.
  const checkFluids = async () => { try { flCheck = await call('validateReportFluids', o.id, flPayload(), { inventoryTx: iv.tx, geometry: geoPayload() }); fl.check = flCheck; } catch (e) { /* shown */ } volOut(); };
  const revalInv = () => new Promise((res) => { clearTimeout(ivTmr); ivTmr = setTimeout(async () => { try { invCheck = await call('validateReportInventory', o.id, iv.tx, { mixes: iv.mixes, fillLoc: fl.fill_loc || (flCheck && flCheck.fill_loc) || null }); } catch (e) { /* shown */ } await checkFluids(); showCheck(); costOut(); drawToday(); res(); }, 250); });
  tabs['2.13'] = async () => {
    renderCalc = () => {};
    // The tanks come from the 14.0 check: work it out first when 14.0 has not been opened yet.
    if (!flCheck) await checkFluids();
    // Mud types offered under Mixing: the mud type of the report header and the whole mud of the well.
    iv.mudTypes = [...new Set([data.report.mud_type, ...(fl.fluids || []).map((f) => f.name)].filter(Boolean))];
    inventoryTab(body, iv, {
      getCheck: () => invCheck,
      txn: txMount,
      tanks: invTanks,
      fluid: invFluid,
      openMix: () => { fl.sub = 'mix'; openTab('2.14'); },
      setRole: async (key, role) => { if (role === (fl.base_roles[key] || null)) delete fl.roles[key]; else fl.roles[key] = role; markDirty(); await revalInv(); await tabs['2.13'](); },
      setFill: (key) => { if (fl.fill_loc !== key) { fl.fill_loc = key; fl.fill_dist = []; } },
      recheck: async () => { await revalInv(); inventoryRefresh(body, iv, invCheck); },
      changed: async (full) => { markDirty(); if (full) await tabs['2.13'](); await revalInv(); inventoryRefresh(body, iv, invCheck); },
    });
    const h = $('.sec-head', body);
    if (h) { h.insertAdjacentHTML('beforeend', `<span class="spacer"></span>${invButton()}`); $('[data-goinv]', h).onclick = () => openTab('inv'); }
  };
  // Tanks of the well with their status (Active or Reserve system) on this report, from 14.0 as on screen.
  const invTanks = () => ((flCheck && (flCheck.tanks || flCheck.locations)) || []).filter((l) => l.kind === 'pit').map((l) => ({ id: l.id, key: l.key, name: l.name, code: l.code, pit_type: l.pit_type, status: l.status, system: l.system, opening_m3: l.opening_m3,
    fluid_type: l.fluid_type || null, capacity_m3: l.capacity_m3, closing_m3: l.closing_m3 }));
  // The hole of 14.0: calculated or not, today's hole fill and the pit it is taken from; the 14.0 volume balance.
  const invFluid = () => ({ auto: !!(flCheck && flCheck.totals && flCheck.totals.hole_auto), hole_fill_m3: flCheck && flCheck.totals ? flCheck.totals.hole_fill_m3 : null,
        fill_loc: fl.fill_loc || (flCheck && flCheck.fill_loc) || null, balance: flCheck ? flCheck.balance : null,
        hole_m3: flCheck && flCheck.totals ? flCheck.totals.hole_m3 : null,
        hole_calc_m3: flCheck && flCheck.hole && flCheck.hole.ok ? flCheck.hole.hole_m3 : null,
        hole_reason: !flCheck ? null : flCheck.hole && flCheck.hole.ok ? null : (flCheck.hole && flCheck.hole.reason) || 'no well geometry',
        hole_first: !!(flCheck && flCheck.hole_first), hole_from_mix: !!(flCheck && flCheck.hole_from_mix),
        hole_open_m3: (((flCheck && (flCheck.tanks || flCheck.locations)) || []).find((l) => l.kind === 'hole') || {}).opening_m3 ?? null });
  // 14.0 → Mixing: the mixes of the report with their products (13.0 consumption), water, base fluid and the tanks and
  // hole they go into. Every change is checked with 13.0 and 14.0 together.
  const mountMix = (el) => {
    if (!el) return;
    iv.mudTypes = [...new Set([data.report.mud_type, ...(fl.fluids || []).map((f) => f.name)].filter(Boolean))];
    const redraw = () => { const e = $('#flMix', body); if (e) { mixRefresh(e, iv, invCheck); const k = $('#mixKpis', e); if (k) k.innerHTML = mixKpis(iv, invCheck); } fluidsRefresh(body, fl, flCheck); };
    const mcb = {
      getCheck: () => invCheck, tanks: invTanks, fluid: invFluid,
      setRole: async (key, role) => { if (role === (fl.base_roles[key] || null)) delete fl.roles[key]; else fl.roles[key] = role; markDirty(); await revalInv(); await tabs['2.14'](); },
      setFill: (key) => { if (fl.fill_loc !== key) { fl.fill_loc = key; fl.fill_dist = []; } },
      recheck: async () => { await revalInv(); redraw(); },
      changed: async (full) => { markDirty(); if (full) { await revalInv(); await tabs['2.14'](); return; } await revalInv(); redraw(); },
    };
    iv.cbRef = mcb; iv.flInfo = invFluid(); iv.flTanks = invTanks();
    el.innerHTML = `<div class="pump-kpis" id="mixKpis" style="margin:8px 0"></div>${mixPanelHtml(iv, iv.flTanks, !can('edit'), { prodRo: true })}
      <ul class="hint" style="line-height:1.6"><li>Mixing: set the volume to mix, the mud type and the mud weight, the water and the base fluid. The products of the mix and their quantities come from Daily product usage (lines there, so the stock and the cost follow): they are changed there only. Volume mixed = weighting material + products + water + base fluid. Then put all of it into tanks of the Active or Reserve system and the hole: each tank gets its share in the volumes above (water, base fluid, products), and the hole share goes through the pit it is filled from.</li></ul>`;
    bindMixPanel(el, iv, iv.flTanks, mcb);
    $$('[data-mxgo13]', el).forEach((b) => { b.onclick = () => { iv.sub = 'consumption'; openTab('2.13'); }; });
    redraw();
  };
  let flTmr;
  const revalFl = () => new Promise((res) => { clearTimeout(flTmr); flTmr = setTimeout(async () => { await checkFluids(); showCheck(); costOut(); drawToday(); res(); }, 250); });
  tabs['2.14'] = async () => {
    // The hole volume follows 1.0 to 5.0 as typed: check again on opening.
    await checkFluids();
    renderCalc = () => {};
    fluidsTab(body, fl, {
      getCheck: () => flCheck,
      txn: txMount,
      checkNow: async () => { await checkFluids(); return flCheck; },
      reportId: o.id, redraw: async () => { await tabs['2.14'](); showCheck(); }, wait: () => revalFl(),
      openInv: () => openTab('inv'),
      changed: async (full) => { markDirty(); if (full) tabs['2.14'](); await revalFl(); fluidsRefresh(body, fl, flCheck); },
      mix: mountMix,
      history: histOpts(),
      // Step 6 of a mud conversion: 10.0 switched to the new system, the old system's checks kept as the second fluid.
      mud: { type: () => md.fluid_type, switchTo: (from, to) => {
        if (md.fluid_type === to) return true;
        if (md.fluid2 && md.fluid2.fluid_type !== md.fluid_type && !window.confirm(`10.0 already has a second fluid (${md.fluid2.fluid_type}). Replace it with the ${md.fluid_type} checks of the day?`)) return false;
        const old = cpFluid(md); delete old.fluid2;
        const keep = { rheo_model: md.rheo_model || 'bingham', weighting: md.weighting || 'weighted' };
        for (const k of Object.keys(md)) if (k !== 'fluid2') delete md[k];
        Object.assign(md, { fluid_type: to, salt_type: to === 'WBM' ? 'NaCl' : 'CaCl2', weighting: keep.weighting, base_sg: MudCalc.DEFAULTS.base_sg[to], lgs_sg: MudCalc.DEFAULTS.lgs_sg, hgs_sg: MudCalc.DEFAULTS.hgs_sg, rheo_model: keep.rheo_model, checks: [{}], extra: [] });
        md.fluid2 = old;
        mudCheck = evalMud(); markDirty(); showCheck();
        toast(`10.0 Mud properties: ${to} is now Fluid 1; the ${from} checks of the day are the second fluid.`);
        return true;
      } },
      conc: () => call('concentrationReport', o.id, { inventoryTx: iv.tx, fluidData: flPayload(), geometry: geoPayload() }),
    });
  };
  // 14.1 Tank schematic: every pit filled to its closing volume of 14.0 (as on screen), with the concentrations of 15.0.
  tabs.tk = async () => {
    await checkFluids();
    renderCalc = () => {};
    body.innerHTML = `${secHead('tk', '<span class="muted sec-sub">closing volumes of 13.0 Daily transaction, concentrations of 15.0</span>')}<div id="flTanks" class="tk-wrap"></div>
      <p class="hint">Each tank of the well filled to its closing volume of 13.0 Daily transaction (with the lines on screen), grouped by Active and Reserve system and the hole. Pick a product to see its concentration in each tank (15.0 Product concentration).</p>`;
    const draw = () => { const el = $('#flTanks', body); if (el && tab === 'tk') tankSchematic(el, flCheck || {}, fl.concData || null, fl.concErr || null); };
    draw();
    try { fl.concData = await call('concentrationReport', o.id, { inventoryTx: iv.tx, fluidData: flPayload(), geometry: geoPayload() }); fl.concErr = null; } catch (e) { fl.concData = null; fl.concErr = e.message; }
    draw();
  };
  // Transaction history (14.0 and 15.0): undo and restore of saved lines. The lines of this report are read again
  // after a change to it; a report with unsaved changes on screen is saved first.
  const reloadLines = async () => {
    const [i2, f2] = await Promise.all([call('getReportInventory', o.id), call('getReportFluids', o.id)]);
    iv.tx = i2.tx.map((t) => ({ ...t })); iv.mixes = (i2.mixes || []).map(cpMix); iv.saved = i2.saved;
    fl.tx = f2.tx.map(cpTx); fl.measured = { ...f2.measured }; fl.include_treatment = f2.include_treatment; fl.fill_loc = f2.fill_loc; fl.fill_dist = f2.fill_dist || null; fl.saved = f2.saved;
    fl.roles = { ...(f2.roles || {}) }; fl.base_roles = { ...(f2.base_roles || {}) };
    fl.equal = { add: ((f2.equal || {}).add || []).map((g) => ({ ...g, pits: [...g.pits] })), remove: [...((f2.equal || {}).remove || [])] };
  };
  const histOpts = () => ({
    reportId: o.id,
    canChange: (rid) => (dirty && rid === o.id ? 'This report has unsaved changes: save it first, then undo or restore its lines.' : null),
    afterChange: async (res) => {
      if (res.report_id === o.id) await reloadLines();
      fl.histCount = null;
      invCheck = await call('validateReportInventory', o.id, iv.tx, { mixes: iv.mixes, fillLoc: fl.fill_loc || (flCheck && flCheck.fill_loc) || null });
      await checkFluids(); showCheck(); costOut();
      await tabs[tab]();
    },
  });
  // 15.0 Product concentration: the mass balance with the 13.0 and 14.0 lines as on screen.
  tabs['2.15'] = async () => {
    renderCalc = () => {};
    body.innerHTML = '<div class="empty">Working out the concentrations…</div>';
    try {
      const d = await call('concentrationReport', o.id, { inventoryTx: iv.tx, fluidData: flPayload(), geometry: geoPayload() });
      if (tab === '2.15') concTab(body, d, { wellId: data.report.well_id, reportId: o.id, reload: () => tabs['2.15'](), history: histOpts() });
    } catch (err) { body.innerHTML = `<div class="notice">${esc(err.message)}</div>`; }
  };
  // 16.0 Hydraulics: from the sections as typed (geometry, bit, ROP, mud checks, pumps, active pits).
  let hy = null;
  const hydLive = () => ({
    geometry: { ...geoPayload(), tfa_mm2: check.calc ? check.calc.tfa_mm2 : null, rop_mh: check.calc ? check.calc.avg_rop_mh : null },
    mudChecks: md.checks, pumps: pumpCheck && pumpCheck.totals ? { flow_m3min: pumpCheck.totals.flow_m3min, total_spm: pumpCheck.totals.total_spm } : {},
    active_m3: flCheck && flCheck.totals ? flCheck.totals.active_m3 : null,
    pump_pressure_kpa: st.s2.pump_pressure_kpa ?? null,
  });
  const hydData = async () => { if (!hy) hy = { ...(await call('hydraulicsReport', o.id)).settings }; return { check_no: hy.check_no, surface_case: hy.surface_case, motor_kpa: hy.motor_kpa, tools_kpa: hy.tools_kpa, cuttings_kgm3: hy.cuttings_kgm3 }; };
  tabs['2.16'] = async () => {
    renderCalc = () => {};
    if (!$('#hyT', body) && !$('#hyReason', body)) body.innerHTML = '<div class="empty">Working out the hydraulics…</div>';
    try {
      const data0 = await hydData();
      const d = await call('hydraulicsReport', o.id, { data: data0, live: hydLive() });
      if (hy.check_no === null && d.result.check_no) hy.check_no = d.result.check_no;
      hydCheck = { errors: (d.result.errors || []).map((m) => ({ section: '2.16', message: m })), warnings: [] };
      if (tab === '2.16') hydTab(body, d, hy, { changed: async () => { markDirty(); await tabs['2.16'](); showCheck(); } });
    } catch (err) { body.innerHTML = `<div class="notice">${esc(err.message)}</div>`; }
  };
  const dmChanged = () => { dm.dirty = true; markDirty(); showCheck(); costOut(); if (dm.onLines) dm.onLines(); };
  tabs.ur = () => { renderCalc = () => {}; remarksTab(body, dm, { changed: dmChanged }); };
  tabs.sc = () => { renderCalc = () => {}; chargesTab(body, dm, { changed: dmChanged }); };
  tabs.inv = () => {
    renderCalc = () => {};
    activeInventoryTab(body, iv, invCheck, fl, flCheck, { open: () => openTab(txTab), back: () => openTab(backTab), backName: secName(backTab) });
  };
  // The Active inventory remembers the section it was opened from, for "Back to report".
  let backTab = '2.13';
  const openTab = async (t) => { if (t === 'inv' && tab !== 'inv') backTab = tab; tab = t; if (navOf(t) === '2.13') txTab = t; showCheck(); await tabs[t](); renderCalc(); };
  $$('#s2tabs [data-t]').forEach((b) => { b.onclick = () => { goHide(); openTab(b.dataset.t === '2.13' ? txTab : b.dataset.t); }; });
  // Checks → the problem: the section (and its sub-tab), the line or field, highlighted, with what to do.
  const tankRoom = (x) => Math.max(0, (Number(x.capacity_m3) || 0) - Math.max(0, Number(x.closing_m3) || 0));
  // Puts need m³ of a mix into tanks with room left (in proportion to the room): tanks of its own system first, then
  // the other system. Returns the tanks used and what did not fit.
  const mixShare = (m, need, skip) => {
    let left = need; const put = [];
    for (const sys of [m.system, m.system === 'reserve' ? 'active' : 'reserve']) {
      if (left <= 1e-6) break;
      const room = invTanks().filter((x) => x.id && x.system === sys && x.status !== 'Out of service' && x.capacity_m3 > 0 && x.id !== skip && x.id !== Number(m.tank))
        .map((x) => [x, tankRoom(x)]).filter(([, r]) => r > 1e-6);
      const tot = room.reduce((a, [, r]) => a + r, 0);
      if (tot <= 1e-6) continue;
      const f = Math.min(1, left / tot);
      for (const [x, r] of room) {
        const v = r * f; left -= v; put.push(x.name);
        const row = (m.transfers || []).find((t) => Number(t.to) === x.id);
        if (row) row.volume_m3 = (Number(row.volume_m3) || 0) + v;
        else (m.transfers || (m.transfers = [])).push({ to: x.id, volume_m3: v, mud_type: m.mud_type || x.fluid_type || null, mw_kgm3: m.mw_kgm3 ?? null });
      }
    }
    return { left: Math.max(0, left), put };
  };
  const V2 = (m3) => `${dv(m3, 'volume', 2) || '0'} ${ul('volume')}`;
  const mixRedo = async () => { if (tab === '2.14' && iv.cbRef) await iv.cbRef.changed(true); else { markDirty(); await revalInv(); await tabs[tab](); } };
  const shareMsg = (done, r) => (r.put.length ? `${V2(done)} put into ${r.put.join(', ')}.${r.left > 1e-6 ? ` ${V2(r.left)} did not fit in any tank: put it into the hole or send it out.` : ''}` : 'No tank has room left: put it into the hole or send it out.');
  // Quick fix: the volume mixed that is not in a tank yet goes into tanks with room.
  const fixMixLeft = async (k) => {
    const m = iv.mixes[k]; if (!m) return;
    const x = ((invCheck && invCheck.mixes) || []).find((y) => y.id === m.id);
    const need = x ? Number(x.left_m3) || 0 : 0;
    if (need <= 1e-6) { toast('Nothing left to put into tanks.'); return; }
    const r = mixShare(m, need);
    await mixRedo();
    toast(shareMsg(need - r.left, r), r.left > 1e-6 || !r.put.length);
  };
  // Quick fix: a mix row that puts more into a tank than it can hold; the extra goes into tanks with room.
  const fixMixRow = async (k, j) => {
    const m = iv.mixes[k]; const t = m && (m.transfers || [])[j]; if (!t) return;
    const x = invTanks().find((y) => y.id === Number(t.to)); if (!x) return;
    const v0 = Number(t.volume_m3) || 0;
    const nv = Math.max(0, v0 - Math.max(0, (Number(x.closing_m3) || 0) - x.capacity_m3));
    const move = v0 - nv;
    if (move <= 1e-6) { toast(`${x.name} has room for this row now.`); return; }
    t.volume_m3 = nv;
    const r = mixShare(m, move, x.id);
    await mixRedo();
    toast(`${x.name} now takes ${V2(nv)}. ${shareMsg(move - r.left, r)}`, r.left > 1e-6 || !r.put.length);
  };
  // Quick fix: more put into the tanks and the hole than was mixed; the typed rows are scaled down to the volume mixed.
  const fixMixOver = async (k) => {
    const m = iv.mixes[k]; const x = ((invCheck && invCheck.mixes) || []).find((y) => y.id === m.id); if (!x) return;
    const rows = (m.transfers || []).filter((t) => !(t.to === 'hole' && t.auto) && Number(t.volume_m3) > 0);
    const fixed = (m.transfers || []).filter((t) => t.to === 'hole' && t.auto).reduce((a, t) => a + (Number(t.volume_m3) || 0), 0);
    const typed = rows.reduce((a, t) => a + Number(t.volume_m3), 0); const want = Math.max(0, x.mixed_m3 - fixed);
    if (typed <= 1e-9) return;
    rows.forEach((t) => { t.volume_m3 = Number(t.volume_m3) * want / typed; });
    await mixRedo();
    toast(`Each row scaled down: ${V2(want)} put into the tanks.`);
  };
  const clickIn = (sel) => { const b = $(sel, body); if (b) b.click(); else toast('Open the section of this check first.', true); };
  const route = (e) => {
    const msg = String(e.message || ''); const sec = e.section; let mm;
    // Mixes (13.0 and 14.0 checks): 14.0 → Mixing, the card of the mix.
    if ((mm = msg.match(/^Mixing "(.+?)"/))) {
      const k = iv.mixes.findIndex((m) => (m.name || 'mix') === mm[1]);
      const card = (b) => $(`[data-mixcard="${k}"]`, b);
      const rowOf = (b, j) => { const c = card(b); return c && j >= 0 ? $$('.fl-dist-t tbody tr', c)[j] : c; };
      const r = { tab: '2.14', prep: () => { fl.sub = 'mix'; }, find: card };
      if (k < 0) return r;
      const m = iv.mixes[k];
      if ((mm = msg.match(/, transfer (\d+)/))) {
        const j = Number(mm[1]) - 1; r.find = (b) => rowOf(b, j); r.focus = `[data-mxtv="${k}:${j}"]`;
      } else if (/enter the volume to mix/.test(msg)) {
        r.find = (b) => { const i = $(`[data-mxk="target_m3"][data-mx="${k}"]`, b); return i && (i.closest('.field') || i); };
        r.focus = `[data-mxk="target_m3"][data-mx="${k}"]`; r.tip = 'Type the volume to mix of this mix.';
      } else if (/than the volume to mix/.test(msg)) {
        r.find = (b) => { const c = card(b); return c && $('.mix-calc', c); };
        r.tip = 'Change the water or the base fluid, or let the program make the mix up to the volume to mix.';
        r.fix = { label: 'Make up to volume to mix', run: () => clickIn(`[data-mxup="${k}"]`) };
      } else if (/put the other .* into tanks/.test(msg)) {
        r.find = (b) => { const c = card(b); return c && $('.fl-dist-t', c); };
        r.tip = 'Raise the volumes below or add a tank (+ Tank), or let the program put the rest into tanks with room.';
        r.fix = { label: 'Put the rest into tanks with room', run: () => fixMixLeft(k) };
      } else if (/more than the .* mixed/.test(msg)) {
        r.find = (b) => { const c = card(b); return c && $('.fl-dist-t', c); };
        r.tip = 'Lower the volumes below so they add up to the volume mixed, or let the program scale each row down.';
        r.fix = { label: 'Scale the rows down to the volume mixed', run: () => fixMixOver(k) };
      }
      return r;
    }
    if (sec === '2.14') {
      if (/^Hole fill/.test(msg)) {
        const find = (b) => $('#flHole .fill-src', b) || $('#flHole', b);
        return /typed before/.test(msg)
          ? { tab: '2.14', find, tip: 'The volumes were typed for each tank on an earlier version. The program can share the hole volume over the tanks by what each holds.', fix: { label: 'Share it over the tanks', run: () => clickIn('[data-fillauto]') } }
          : { tab: '2.14', find, tip: 'Click the other system, or put more mud into these tanks: a receipt, a mix or a tank transfer.' };
      }
      if (/fill the hole|hole is filled from|change in hole volume/.test(msg)) return { tab: '2.14', find: (b) => $('#flHole .fill-src', b) || $('#flHole', b), tip: 'Choose the system the mud for the hole is taken from.' };
      const locs = (flCheck && (flCheck.tanks || flCheck.locations)) || [];
      const l = locs.filter((x) => msg.startsWith(`${x.name}:`)).sort((a, b) => b.name.length - a.name.length)[0];
      if (l) {
        // The one tank that fills the hole runs empty: share the hole volume over the Active system instead.
        if (/more fluid leaves/.test(msg) && fl.fill_loc === l.key && flCheck.totals.hole_fill_m3 > 0) return { tab: '2.14', find: (b) => $('#flHole .fill-src', b), tip: `All the mud for the hole is taken from ${l.name}. The program can take it from all the tanks of the Active system.`, fix: { label: 'Take it from the Active system', run: () => clickIn('[data-fillsys="sys:active"]') } };
        // Over its capacity with a mix put into it: the extra of the mix can go into tanks with room.
        const over = /more than its capacity/.test(msg); let mk = -1; let mj = -1;
        if (over) (iv.mixes || []).forEach((m, k) => { if (mk >= 0 || m.tank) return; const j = (m.transfers || []).findIndex((t) => String(t.to) === String(l.key) && Number(t.volume_m3) > 0); if (j >= 0) { mk = k; mj = j; } });
        return { ...(mk >= 0 ? { fix: { label: 'Move the extra of the mix to tanks with room', run: () => fixMixRow(mk, mj) } } : {}), tab: '2.14', find: (b) => $(`#flLoc tr[data-lk="${CSS.escape(l.key)}"]`, b),
          tip: /more fluid leaves/.test(msg) ? `More leaves ${l.name} today than it holds: lower a transfer, a loss or the hole fill taken from it (the columns of this row show each movement).`
            : /capacity/.test(msg) ? `${l.name} would hold more than its capacity: move some into another tank (Tank transfers) or put less into it.` : '' };
      }
      if ((mm = msg.match(/^Line (\d+)/))) {
        const i = Number(mm[1]) - 1; const t = fl.tx[i];
        if (t) return { tab: '2.14', prep: () => { fl.sub = t.tx_type; }, find: (b) => $(`#flT tr[data-fx="${i}"]`, b) };
      }
      if (/fluid stock/.test(msg)) return { tab: '2.14', find: (b) => $('#flStock', b) };
    }
    if (sec === '2.13') {
      let i = -1;
      if ((mm = msg.match(/^Line (\d+)/))) i = Number(mm[1]) - 1;
      else if ((mm = msg.match(/^(Receipt|Consumption|Transfer out|Adjustment) of (.+?):/))) {
        const ty = { Receipt: 'receipt', Consumption: 'consumption', 'Transfer out': 'transfer_out', Adjustment: 'adjustment' }[mm[1]];
        const p = (iv.catalog || []).find((x) => x.name === mm[2]);
        i = p ? iv.tx.findIndex((t) => t.tx_type === ty && Number(t.product_id) === Number(p.product_id)) : -1;
      }
      if (i >= 0 && iv.tx[i]) { const t = iv.tx[i]; return { tab: '2.13', prep: () => { iv.sub = t.tx_type; }, find: (b) => $(`#ivT tr[data-ix="${i}"]`, b) }; }
      const p = (iv.catalog || []).filter((x) => msg.startsWith(`${x.name}:`)).sort((a, b) => b.name.length - a.name.length)[0];
      if (p) return { tab: '2.13', find: (b) => $$('#ivStock tr', b).find((tr) => (tr.textContent || '').includes(p.name)) };
    }
    if (sec === 'sc' && (mm = msg.match(/^(Daily mud engineer service|Daily services), line (\d+)/))) {
      const k = mm[1] === 'Daily services' ? 'services' : 'engineering';
      const i = dm[k].indexOf(dmLines(k)[Number(mm[2]) - 1]);
      const sel = `#scT [data-i="${i}"][data-f="description"]`;
      return { tab: 'sc', prep: () => { dm.sub = k; }, find: (b) => { const x = $(sel, b); return x && x.closest('tr'); }, focus: sel, tip: 'Type a description, or remove the line (✕).' };
    }
    return { tab: S2_TABS.some((t) => t[0] === sec) ? sec : tab };
  };
  body._balIssues = () => allChecks().errors.filter((e) => e.section === '2.14' || /^Mixing "/.test(e.message));
  body._goCheck = (e) => goCheck(e);
  const goCheck = async (e) => {
    const r = route(e);
    if (r.prep) r.prep();
    await openTab(r.tab);
    await new Promise((res) => setTimeout(res, 60));
    const el = (r.find && r.find(body)) || goGuess(body, e.message) || $('.sec-head', body);
    goFlash(el);
    if (r.focus) { const f = $(r.focus, body); if (f && !f.readOnly) f.focus({ preventScroll: true }); }
    goNote(`[${secName(e.section)}] ${e.message}`, r.tip, r.fix);
  };
  const validate = async () => {
    [check, mudCheck, pumpCheck] = await Promise.all([call('validateReportS2', o.id, payload()), call('validateReportMud', o.id, mudPayload()), call('validateReportPumps', o.id, pumpPayload(), { fromConfig: pu.refresh })]);
    solidsCheck = await call('validateReportSolids', o.id, solidsPayload(), { flowM3min: flowNow() });
    invCheck = await call('validateReportInventory', o.id, iv.tx, { mixes: iv.mixes, fillLoc: fl.fill_loc || (flCheck && flCheck.fill_loc) || null });
    await checkFluids();
    hydCheck = await call('validateReportHydraulics', o.id, await hydData(), hydLive());
    showCheck(); renderCalc();
    return allChecks().errors.length;
  };
  $('#val').onclick = async () => { const n = await validate(); toast(n ? `${n} problems to correct` : 'All sections check out'); };
  if ($('#svv') && o.onValidateSave) $('#svv').onclick = () => o.onValidateSave();
  const save = async (strict) => {
    if (st.bhaEdit && st.bhaEdit.dirty) {
      const e = st.bhaEdit;
      await call('saveBha', { id: e.id, name: e.name, bha_no: e.bha_no, hole_size_mm: e.hole_size_mm, purpose: e.purpose, notes: e.notes, well_id: e.well_id, row_version: e.row_version, components: e.comps });
      st.bhaEdit = null;
    }
    const r = await call('saveReportS2', o.id, payload(), { strict });
    const m = await call('saveReportMud', o.id, mudPayload(), { strict });
    const p = await call('saveReportPumps', o.id, pumpPayload(), { strict, refresh: pu.refresh });
    pu.refresh = false; pu.saved = true;
    const sv = await call('saveReportSolids', o.id, solidsPayload(), { strict, flowM3min: p.totals.flow_m3min });
    so.fromConfig = false; so.saved = true;
    const ivs = await call('saveReportInventory', o.id, iv.tx, { strict, mixes: iv.mixes, fillLoc: fl.fill_loc || (flCheck && flCheck.fill_loc) || null });
    iv.saved = true;
    if (ivs.skipped) toast(`${ivs.skipped} product line${ivs.skipped > 1 ? 's were' : ' was'} not saved: no product or quantity (products, 13.0 Daily transaction)`, true);
    // After the products: the treatment volume is read from the saved 13.0 lines.
    const fls = await call('saveReportFluids', o.id, flPayload(), { strict });
    fl.saved = true;
    if (fls.skipped) toast(`${fls.skipped} fluid line${fls.skipped > 1 ? 's were' : ' was'} not saved: no volume or pit (volumes, 13.0 Daily transaction)`, true);
    // 16.0 Hydraulics: the inputs and the results, with the sections as saved above.
    const hs = await call('saveReportHydraulics', o.id, await hydData(), hydLive());
    hydCheck = { errors: hs.errors, warnings: [] };
    // 17.0 and 18.0, when changed.
    if (dm.dirty) {
      await call('saveDmr', o.id, { treatment_html: dm.treatment_html, comments_html: dm.comments_html, engineering: dmLines('engineering'), services: dmLines('services'), me_rate: dm.me_rate, me_rate_manual: dm.me_rate_manual });
      dm.dirty = false; dm.carried = false;
    }
    check = r; mudCheck = m; pumpCheck = p; solidsCheck = sv; invCheck = ivs; flCheck = fls; fl.check = fls; dirty = false; showCheck(); volOut();
    if (tab === '2.5') await tabs['2.5']();
  };
  // Build 90: the daily ME (mud engineer) service rate, in the Report header (o.meHost). The mud engineer service lines
  // of 18.0 take it as their rate, unless a line was given a rate of its own there.
  if (o.meHost) {
    const cur = dm.currency || '';
    o.meHost.innerHTML = `<label title="Rate per day of the mud engineer service, for this report">ME service rate / day${cur ? ` (${esc(cur)})` : ''}</label>
      <input id="meRate" type="number" min="0" step="any" value="${esc(rateIn(dm.me_rate))}" placeholder="rate per day" ${can('edit') ? '' : 'readonly'}>
      <div class="hint" id="meHint"></div>`;
    function setRate(v, manual) {
      dm.me_rate = v; dm.me_rate_manual = manual;
      if (v !== null) dm.engineering.forEach((l) => { if (!l.rate_manual) l.rate = v; });
      dm.dirty = true; markDirty(); hint(); costOut();
      if (tab === 'sc') tabs.sc();
    }
    const hint = () => {
      const n = dm.engineering.filter((l) => !l.rate_manual).length; const own = dm.engineering.length - n;
      const c = dm.me_charge;
      const lines = `${n} mud engineer line${n === 1 ? '' : 's'} of 18.0 at this rate${own ? `, ${own} with a rate of ${own === 1 ? 'its' : 'their'} own` : ''}.`;
      const el = $('#meHint');
      if (c) {
        const how = `${fmtCost(c.amount)}${cur ? ` ${cur}` : ''} per month ÷ ${c.days} days`;
        el.innerHTML = dm.me_rate_manual ? `${dm.me_rate === null ? 'The rates typed on the 18.0 lines are kept' : 'Typed on this report'}. Monthly charge: ${esc(how)} = ${esc(fmtCost(c.rate))}.${can('edit') ? ' <button class="btn sm" type="button" id="meAuto">Use monthly charge</button>' : ''} ${dm.me_rate === null ? '' : esc(lines)}` : `${esc(how)}. ${esc(lines)}`;
        if ($('#meAuto')) $('#meAuto').onclick = () => { $('#meRate').value = rateIn(c.rate); setRate(c.rate, false); };
      } else el.textContent = dm.me_rate === null ? 'Type the rate, or validate a monthly engineering charge in Well configuration.' : `${lines} Carried to the next report.`;
    };
    hint();
    $('#meRate').addEventListener('input', (e) => {
      const v = e.target.value === '' ? null : Number(e.target.value);
      setRate(Number.isFinite(v) ? v : null, v !== null);
    });
    // Left blank: back to the rate of the monthly engineering charge.
    $('#meRate').addEventListener('change', (e) => { if (e.target.value === '' && dm.me_charge) { e.target.value = rateIn(dm.me_charge.rate); setRate(dm.me_charge.rate, false); } });
    dm.onLines = hint;
  }
  await openTab(tab);
  costOut(); volOut();
  return { save, validate, tab: () => tab, dirty: () => dirty };
}

// 11.0 Mud pumps: the pumps and their specifications come from the well configuration (read-only here); the user
// enters the SPM of each pump. Flow rate = SPM × displacement per stroke × volumetric efficiency (services/calc.js).
function pumpsTab(body, pu, cb) {
  const c = cb.getCheck();
  const typeNote = (p) => (p.acting === 'double' ? 'double-acting' : 'single-acting');
  const pct = (v) => (v === null || v === undefined ? '–' : `${(Number(v) * 100).toFixed(0)} %`);
  const rows = c.rows;
  if (!rows.length) {
    body.innerHTML = `${secHead('2.11')}<div class="empty">No mud pumps in the well configuration yet. Add them in Rig equipment → Mud pump configuration (type, liner, stroke, efficiency and maximum SPM), then come back to enter the SPM.</div>`;
    return;
  }
  const prevHas = pu.prev && pu.pumps.some((p) => pu.prev.spm[p.pump_id] !== undefined && pu.prev.spm[p.pump_id] !== null);
  body.innerHTML = `${secHead('2.11', `<span class="muted sec-sub">${rows.length} pump${rows.length > 1 ? 's' : ''} from the well configuration · enter SPM only</span>`)}
    ${pu.config_changed ? `<div class="notice">The pump configuration of this well has changed since this report was saved. The report keeps the data it was calculated with. <button class="btn sm" id="puRefresh">Use the current configuration</button></div>` : ''}
    <div class="pump-kpis" id="puKpis"></div>
    <div class="checks"><table class="edit pump-table" id="puT"><thead><tr>
      <th>Pump</th><th>Type</th><th class="num">${uh('Liner × stroke', 'length')}</th>
      <th class="num">Vol. eff.</th><th class="num">${uh('Displ. 100 %', 'displacement')}</th><th class="num">${uh('Displ. at eff.', 'displacement')}</th>
      <th class="num spm-h">SPM</th><th class="num">Max SPM</th><th class="num">${uh('Flow rate', 'flow_rate')}</th><th class="num">${uh('Rating', 'pressure')}</th></tr></thead>
      <tbody>${rows.map((r, i) => `<tr data-i="${i}" class="${r.running ? 'running' : ''}">
        <td class="pump-name"><b>${esc(r.name || r.pump_code)}</b><div class="muted small">${esc([r.pump_code, r.manufacturer, r.model].filter(Boolean).join(' · '))}</div></td>
        <td class="nowrap">${esc(r.pump_type || '')}<div class="muted small">${esc(typeNote(r))}</div>${r.status && r.status !== 'Available' ? `<div>${pill(r.status)}</div>` : ''}</td>
        <td class="num ro nowrap">${esc(dv(r.liner_id_mm, 'length', 3))} × ${esc(dv(r.stroke_length_mm, 'length', 3))}${r.acting === 'double' ? `<div class="small">rod ${esc(dv(r.rod_diameter_mm, 'length', 3))}</div>` : ''}</td>
        <td class="num ro">${esc(pct(r.vol_efficiency))}</td>
        <td class="num calc" data-pc="d100">${esc(dv(r.displacement_100_m3stk, 'displacement', 4))}${r.displacement_source === 'manufacturer' ? ' <span class="tag approved" title="Manufacturer displacement from the well configuration">mfr</span>' : ''}</td>
        <td class="num calc" data-pc="deff">${esc(dv(r.displacement_eff_m3stk, 'displacement', 4))}</td>
        <td class="num spm-c"><input data-spm="${i}" type="number" min="0" step="any" inputmode="decimal" placeholder="0" value="${esc(pu.pumps[i].spm ?? '')}" ${can('edit') ? '' : 'readonly'}></td>
        <td class="num ro">${esc(r.max_spm ?? '–')}<div class="util" data-pc="util"></div></td>
        <td class="num calc flow" data-pc="flow">${esc(dv(r.flow_m3min, 'flow_rate', 1))}</td>
        <td class="num ro">${esc(dv(r.max_pressure_kpa, 'pressure', 0))}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="6"><b>Total, running pumps</b></td><td class="num" data-pt="spm"></td><td></td><td class="num flow" data-pt="flow"></td><td class="num" data-pt="p"></td></tr></tfoot></table></div>
    <div class="toolbar" style="margin-top:8px">${prevHas && can('edit') ? `<button class="btn sm" id="puPrev">Use the SPM of report #${esc(pu.prev.report_no)}</button>` : ''}<span class="spacer"></span><span class="muted">Grey cells come from the well configuration (Rig equipment → Mud pump configuration); green cells are calculated.</span></div>
    <ul class="hint" style="line-height:1.6">
      <li>Displacement per stroke at 100 %: single-acting triplex or quintuplex = n × π/4 × D² × S; double-acting duplex = 2 × π/4 × S × (2D² − d²), with D the liner ID, d the rod diameter and S the stroke length. A manufacturer displacement in the configuration is used instead when given.</li>
      <li>Flow rate = SPM × displacement per stroke × volumetric efficiency. Total flow rate = sum of the running pumps.</li>
      <li>Rating: pressure rating of the pump; with several pumps running, the lowest rating of the running pumps is shown in the total.</li>
    </ul>`;
  pumpsRefresh(body, c);
  $$('[data-spm]', body).forEach((el) => {
    el.addEventListener('input', () => { pu.pumps[Number(el.dataset.spm)].spm = el.value === '' ? null : Number(el.value); cb.changed(); });
  });
  if ($('#puRefresh')) $('#puRefresh').onclick = () => cb.refresh();
  if ($('#puPrev')) $('#puPrev').onclick = () => cb.usePrev();
}

// Calculated cells and totals of the mud pump table, without redrawing the inputs.
function pumpsRefresh(body, c) {
  if (!$('#puT', body)) return;
  const t = c.totals;
  c.rows.forEach((r, i) => {
    const tr = $(`#puT tr[data-i="${i}"]`, body);
    if (!tr) return;
    tr.classList.toggle('running', r.running);
    const bad = c.errors.some((e) => e.message.startsWith(`${r.name || r.pump_code}:`));
    tr.classList.toggle('err', bad);
    $('[data-pc="flow"]', tr).textContent = dv(r.flow_m3min, 'flow_rate', 1);
    const u = $('[data-pc="util"]', tr);
    if (u) u.innerHTML = r.spm_utilization === null || !r.running ? '' : `<span class="bar"><span style="width:${Math.min(100, r.spm_utilization * 100).toFixed(0)}%" class="${r.spm_utilization > 1 ? 'over' : ''}"></span></span>${(r.spm_utilization * 100).toFixed(0)} %`;
  });
  $('[data-pt="spm"]', body).textContent = t.running ? String(+t.total_spm.toFixed(2)) : '–';
  $('[data-pt="flow"]', body).textContent = t.flow_m3min === null ? '–' : dv(t.flow_m3min, 'flow_rate', 1);
  $('[data-pt="p"]', body).textContent = t.max_pressure_kpa === null ? '–' : dv(t.max_pressure_kpa, 'pressure', 0);
  $('#puKpis', body).innerHTML = `
    <div class="kpi"><div class="k">Total flow rate</div><div class="v">${esc(t.flow_m3min === null ? '–' : dv(t.flow_m3min, 'flow_rate', 1))} <small>${esc(ul('flow_rate'))}</small></div><div class="s">SPM × displacement × efficiency</div></div>
    <div class="kpi"><div class="k">Pumps running</div><div class="v">${t.running} <small>of ${t.pumps}</small></div><div class="s">${t.running ? `${esc(String(+t.total_spm.toFixed(2)))} SPM in total` : 'Enter the SPM of each pump'}</div></div>
    <div class="kpi"><div class="k">Pressure rating</div><div class="v">${esc(t.max_pressure_kpa === null ? '–' : dv(t.max_pressure_kpa, 'pressure', 0))} <small>${esc(ul('pressure'))}</small></div><div class="s">Lowest of the running pumps</div></div>`;
}

// 12.0 Solids control equipment: shakers and the other equipment of the well configuration (read-only here). Entered
// on the report: screens installed today (shakers and mud cleaners), hours run, oil on cuttings, and underflow /
// overflow densities for mud cleaners, desanders, desilters and centrifuges.
function solidsTab(body, so, cb) {
  const c = cb.getCheck();
  const ro = !can('edit');
  const n = (v) => (v === null || v === undefined ? '' : v);
  const info = (u) => `<b>${esc(u.name || u.code)}</b><div class="muted small">${esc([u.code, u.manufacturer, u.model].filter(Boolean).join(' · '))}</div>${u.status && u.status !== 'Active' ? `<div>${pill(u.status)}</div>` : ''}`;
  const decks = (u) => Math.max(u.number_of_screens || 0, (u.screens || []).length);
  const maxDecks = Math.max(1, ...so.shakers.map(decks), ...so.equipment.filter((u) => so.options.screened.includes(u.category)).map(decks));
  const screenCells = (u, grp, i) => Array.from({ length: maxDecks }, (_, d) => (d < decks(u)
    ? `<td class="scr"><input data-sg="${grp}" data-si="${i}" data-sd="${d}" value="${esc((u.screens[d] || {}).mesh || '')}" title="${esc((u.screens[d] || {}).api_number ? `API ${u.screens[d].api_number}` : `Deck ${d + 1}`)}" placeholder="–" ${ro ? 'readonly' : ''}></td>`
    : '<td class="scr na"></td>')).join('');
  const inp = (grp, i, k, val, q, extra = '') => `<input data-ug="${grp}" data-ui="${i}" data-uk="${k}" ${q ? `data-q="${q}"` : ''} type="number" min="0" step="any" value="${esc(q ? dn(val, q) : n(val))}" ${ro ? 'readonly' : ''} ${extra}>`;
  // Oil on cuttings: typed, or worked out from a retort test (the button opens it).
  const oocCell = (grp, i, u) => {
    const r = u.retort && window.OOC ? OOC.calc(u.retort) : null;
    const byRetort = !!(r && r.ok);
    return `<span style="display:inline-flex;gap:4px;align-items:center">${byRetort ? `<input type="number" value="${esc(String(+Number(dn(r.oil_wet_pct, 'percent')).toFixed(2)))}" readonly title="From the retort test: ${esc(r.oil_wet_gkg.toFixed(1))} g/kg wet${r.oil_dry_gkg !== null ? `, ${r.oil_dry_gkg.toFixed(1)} g/kg dry cuttings` : ''}">` : inp(grp, i, 'ooc_pct', u.ooc_pct, 'percent', 'max="100"')}
      <button class="btn sm ${byRetort ? 'primary' : u.retort ? 'danger' : ''}" type="button" data-ret="${grp}:${i}" title="${byRetort ? 'Worked out from the retort test: open it' : u.retort ? 'Retort test not complete' : 'Work it out from a retort test'}">Retort</button></span>`;
  };
  const cats = [...new Set(so.equipment.map((u) => u.category))];
  if (!so.shakers.length && !so.equipment.length) {
    body.innerHTML = `${secHead('2.12')}<div class="empty">No solids control equipment in the well configuration yet. Add shakers, mud cleaners, desanders, desilters, degassers, centrifuges and mud coolers in Rig equipment → Solids control; they appear here.</div>`;
    return;
  }
  body.innerHTML = `${secHead('2.12', `<span class="muted sec-sub">${so.shakers.length + so.equipment.length} units from the well configuration</span>`)}
    ${so.config_changed ? '<div class="notice">The solids control equipment of this well has changed since this report was saved. The report keeps the equipment it was entered with. <button class="btn sm" id="soRefresh">Use the current configuration</button></div>' : ''}
    <div class="pump-kpis" id="soKpis"></div>
    <h3>Shale shakers</h3>
    ${so.shakers.length ? `<div class="checks"><table class="edit solids-table" id="soSh"><thead><tr><th>Shaker</th>${Array.from({ length: maxDecks }, (_, d) => `<th class="scr">Deck ${d + 1}<div class="u">mesh</div></th>`).join('')}
      <th class="num">${uh('Capacity', 'flow_rate')}</th><th class="num">Hours run</th><th class="num">${uh('Oil on cuttings', 'percent')}</th></tr></thead>
      <tbody>${so.shakers.map((u, i) => `<tr data-i="${i}"><td class="unit">${info(u)}</td>${screenCells(u, 'shakers', i)}
        <td class="num ro">${esc(dv(u.rated_capacity_m3min, 'flow_rate', 0) || '–')}</td>
        <td class="num in">${inp('shakers', i, 'hours', u.hours, null, 'max="24"')}</td><td class="num in">${oocCell('shakers', i, u)}</td></tr>`).join('')}</tbody></table></div>`
    : '<div class="empty">No shale shakers in the well configuration.</div>'}
    <h3>Other solids control equipment</h3>
    ${so.equipment.length ? `<div class="checks"><table class="edit solids-table" id="soEq"><thead><tr><th>Equipment</th><th>Category</th><th>Screens (mesh)</th><th class="num">Units</th>
      <th class="num">Hours run</th><th class="num">${uh('Underflow', 'mud_weight')}</th><th class="num">${uh('Overflow', 'mud_weight')}</th><th class="num">${uh('UF − OF', 'mud_weight')}</th><th class="num">${uh('Oil on cuttings', 'percent')}</th></tr></thead>
      <tbody>${cats.map((cat) => so.equipment.map((u, i) => [u, i]).filter(([u]) => u.category === cat).map(([u, i]) => {
        const dens = so.options.density.includes(u.category);
        const scr = so.options.screened.includes(u.category);
        return `<tr data-i="${i}"><td class="unit">${info(u)}</td><td>${esc(u.category)}${u.equipment_type ? `<div class="muted small">${esc(u.equipment_type)}</div>` : ''}</td>
          <td class="scrs">${scr ? (decks(u) ? Array.from({ length: decks(u) }, (_, d) => `<input data-sg="equipment" data-si="${i}" data-sd="${d}" value="${esc((u.screens[d] || {}).mesh || '')}" placeholder="–" title="Deck ${d + 1}" ${ro ? 'readonly' : ''}>`).join('') : '<span class="muted">no decks set</span>') : '<span class="muted">–</span>'}</td>
          <td class="num ro">${esc(n(u.units))}</td>
          <td class="num in">${inp('equipment', i, 'hours', u.hours, null, 'max="24"')}</td>
          ${dens ? `<td class="num in">${inp('equipment', i, 'uf_kgm3', u.uf_kgm3, 'mud_weight')}</td><td class="num in">${inp('equipment', i, 'of_kgm3', u.of_kgm3, 'mud_weight')}</td><td class="num calc" data-dd="${i}"></td>` : '<td class="na"></td><td class="na"></td><td class="na"></td>'}
          <td class="num in">${u.category === 'Mud Cleaner' || u.category === 'Centrifuge' ? oocCell('equipment', i, u) : ''}</td></tr>`;
      }).join('')).join('')}</tbody></table></div>`
    : '<div class="empty">No mud cleaners, desanders, desilters, degassers, centrifuges or mud coolers in the well configuration.</div>'}
    <p class="muted" style="margin-top:8px">Grey cells come from Rig equipment → Solids control. Screens start from the previous report${so.prev_report_no ? ` (#${esc(so.prev_report_no)})` : ''}, or from the configuration, and can be changed when screens are replaced.</p>
    <ul class="hint" style="line-height:1.6">
      <li>Shaker load = circulating rate (11.0 Mud pumps) ÷ rated capacity of the shakers running (hours run above 0). Above 100 % a warning is shown.</li>
      <li>UF − OF = underflow density − overflow density: the weight the unit takes out of the mud. An underflow lighter than the overflow is flagged.</li>
      <li>Oil on cuttings: type it, or press Retort and enter the retort test (EPA 40 CFR 435 Appendix 7, from API RP 13B-2): wet cuttings = B − A, dry solids = E − A, oil = D − (C + water), or oil volume × base fluid SG; oil on cuttings = oil ÷ wet cuttings × 100 (% by weight, wet basis). The dry basis (g/kg dry cuttings) and the mass balance (0.95 to 1.05) are shown with it.</li>
    </ul>`;
  solidsRefresh(body, so, c);
  $$('[data-uk]', body).forEach((el) => el.addEventListener('input', () => {
    const u = so[el.dataset.ug][Number(el.dataset.ui)];
    u[el.dataset.uk] = el.dataset.q ? cv(el.value, el.dataset.q) : (el.value === '' ? null : Number(el.value));
    cb.changed();
  }));
  $$('[data-sg]', body).forEach((el) => el.addEventListener('input', () => {
    const u = so[el.dataset.sg][Number(el.dataset.si)];
    const d = Number(el.dataset.sd);
    while (u.screens.length <= d) u.screens.push({ position: u.screens.length + 1, mesh: null, api_number: null });
    u.screens[d] = { ...u.screens[d], position: d + 1, mesh: el.value.trim() || null, api_number: null };
    cb.changed();
  }));
  if ($('#soRefresh')) $('#soRefresh').onclick = () => cb.refresh();
  $$('[data-ret]', body).forEach((b) => { b.onclick = () => { const [g, i] = b.dataset.ret.split(':'); retortDialog(so[g][Number(i)], ro, () => { cb.changed(); solidsTab(body, so, cb); }); }; });
}

// Retort test for oil on cuttings (src/services/ooc.js does the sums, the same as the checks on the server).
function retortDialog(u, ro, done) {
  const r0 = { method: 'weight', ...(u.retort || {}) };
  const F = [['a_g', 'A · empty retort assembly (cup, lid, steel wool)', 'g'], ['b_g', 'B · retort assembly + wet cuttings', 'g'], ['e_g', 'E · retort assembly + dry cuttings (after retorting, cooled)', 'g']];
  const W = [['c_g', 'C · empty liquid receiver', 'g'], ['d_g', 'D · receiver + oil and water recovered', 'g']];
  const V = [['oil_ml', 'Oil recovered (read on the receiver)', 'mL'], ['oil_sg', 'Base fluid SG', '']];
  const row = ([k, l, unit]) => `<tr><td>${esc(l)}</td><td class="num"><span class="qty"><input data-rk="${k}" type="number" step="any" min="0" value="${esc(r0[k] ?? '')}" ${ro ? 'readonly' : ''} style="width:110px"><span class="u">${esc(unit)}</span></span></td></tr>`;
  const m = openModal({
    title: `Oil on cuttings · retort test · ${u.name || u.code || ''}`, size: 'medium',
    body: `<div class="toolbar" style="gap:14px;margin:0 0 8px"><label class="check-line"><input type="radio" name="rtm" value="weight" ${r0.method !== 'volume' ? 'checked' : ''} ${ro ? 'disabled' : ''}> Oil by weight (receiver C and D)</label>
        <label class="check-line"><input type="radio" name="rtm" value="volume" ${r0.method === 'volume' ? 'checked' : ''} ${ro ? 'disabled' : ''}> Oil by volume × base fluid SG</label></div>
      <table class="data compact"><tbody>${F.map(row).join('')}<tr id="rtW"><td colspan="2" style="padding:0"><table class="data compact" style="margin:0"><tbody>${W.map(row).join('')}</tbody></table></td></tr>
        <tr id="rtV"><td colspan="2" style="padding:0"><table class="data compact" style="margin:0"><tbody>${V.map(row).join('')}</tbody></table></td></tr>
        ${row(['water_ml', 'V · water recovered', 'mL'])}</tbody></table>
      <div id="rtOut" style="margin-top:10px"></div>
      <p class="hint">EPA 40 CFR 435 Subpart A, Appendix 7 (from API RP 13B-2). Wet cuttings Mw = B − A; dry solids Md = E − A; oil Mo = D − (C + V) (water 1 g/mL), or oil volume × base fluid SG. Oil on cuttings = Mo ÷ Mw × 100 % by weight (wet basis); on dry cuttings = Mo ÷ Md × 1000 g/kg. Mass balance (Md + Mo + V) ÷ Mw must be 0.95 to 1.05, else repeat the test.</p>`,
    buttons: [
      ...(!ro && u.retort ? [{ label: 'Remove retort test', cls: 'danger', onClick: () => { u.retort = null; done(); return true; } }] : []),
      'spacer', { label: ro ? 'Close' : 'Cancel' },
      ...(ro ? [] : [{ label: 'Use this result', cls: 'primary', onClick: () => {
        const r = read(); const c = OOC.calc(r);
        if (!c.ok) { toast(`Retort test: ${c.errors.join('; ')}`, true); return false; }
        u.retort = r; u.ooc_pct = +c.oil_wet_pct.toFixed(6); done(); return true;
      } }]),
    ],
  });
  const read = () => { const r = { method: ($('input[name="rtm"]:checked', m.body) || {}).value || 'weight' }; $$('[data-rk]', m.body).forEach((el) => { r[el.dataset.rk] = el.value === '' ? null : Number(el.value); }); return r; };
  const f = (v, d = 2) => (v === null || v === undefined ? '–' : Number(v).toFixed(d));
  const show = () => {
    const r = read();
    $('#rtW', m.body).style.display = r.method === 'volume' ? 'none' : '';
    $('#rtV', m.body).style.display = r.method === 'volume' ? '' : 'none';
    const c = OOC.calc(r);
    $('#rtOut', m.body).innerHTML = c.ok ? `<div class="pump-kpis">
        <div class="kpi"><div class="k">Oil on cuttings (wet)</div><div class="v">${f(c.oil_wet_pct)} <small>% wt</small></div><div class="s">${f(c.oil_wet_gkg, 1)} g/kg wet cuttings</div></div>
        <div class="kpi"><div class="k">Oil on dry cuttings</div><div class="v">${f(c.oil_dry_gkg, 1)} <small>g/kg</small></div><div class="s">${f(c.oil_dry_pct)} % of the dry solids</div></div>
        <div class="kpi"><div class="k">Sample</div><div class="v">${f(c.wet_g)} <small>g wet</small></div><div class="s">oil ${f(c.oil_g)} g · water ${f(c.water_g)} g (${f(c.water_pct, 1)} %) · solids ${f(c.dry_g)} g (${f(c.solids_pct, 1)} %)</div></div>
        <div class="kpi"><div class="k">Mass balance</div><div class="v ${c.balance < 0.95 || c.balance > 1.05 ? 'bad' : ''}">${f(c.balance, 3)}</div><div class="s">(solids + oil + water) ÷ wet; 0.95 to 1.05</div></div></div>
        ${c.warnings.map((w) => `<div class="notice warn">${esc(w)}</div>`).join('')}`
      : `<div class="muted">${esc(c.errors.length ? `To work it out: ${c.errors.join('; ')}.` : 'Enter the retort weights.')}</div>`;
  };
  $$('[data-rk], input[name="rtm"]', m.body).forEach((el) => el.addEventListener('input', show));
  $$('input[name="rtm"]', m.body).forEach((el) => el.addEventListener('change', show));
  show();
}

// Calculated cells and the figures above the tables.
function solidsRefresh(body, so, c) {
  if (!$('#soKpis', body)) return;
  const t = c.totals;
  c.equipment.forEach((x, i) => { const td = $(`[data-dd="${i}"]`, body); if (td) td.textContent = x.delta_kgm3 === null ? '' : dv(x.delta_kgm3, 'mud_weight', 2); });
  const loadTxt = t.load === null ? '–' : `${(t.load * 100).toFixed(0)} %`;
  $('#soKpis', body).innerHTML = `
    <div class="kpi"><div class="k">Shakers running</div><div class="v">${t.shakers_running} <small>of ${t.shakers}</small></div><div class="s">${t.shaker_hours ? `${esc(String(+t.shaker_hours.toFixed(2)))} shaker hours` : 'Enter the hours run'}</div></div>
    <div class="kpi"><div class="k">Shaker load</div><div class="v ${t.load > 1 ? 'bad' : ''}">${esc(loadTxt)}</div><div class="s">${t.flow_m3min ? `${esc(dv(t.flow_m3min, 'flow_rate', 0))} ${esc(ul('flow_rate'))} over ${t.capacity_known ? `${esc(dv(t.shaker_capacity_m3min, 'flow_rate', 0))} ${esc(ul('flow_rate'))}` : 'capacity not set'}` : 'No circulating rate in 11.0 Mud pumps'}</div></div>
    <div class="kpi"><div class="k">Other equipment running</div><div class="v">${t.equipment_running} <small>of ${t.equipment}</small></div><div class="s">hours run above 0</div></div>
    <div class="kpi"><div class="k">Oil on cuttings</div><div class="v">${t.ooc_avg_pct === null || t.ooc_avg_pct === undefined ? '–' : `${esc(String(+Number(dn(t.ooc_avg_pct, 'percent')).toFixed(2)))} <small>${esc(ul('percent'))}</small>`}</div><div class="s">${t.ooc_units ? `average of ${t.ooc_units} unit${t.ooc_units > 1 ? 's' : ''}, wet basis${t.ooc_dry_avg_gkg !== null && t.ooc_dry_avg_gkg !== undefined ? ` · ${t.ooc_dry_avg_gkg.toFixed(1)} g/kg dry` : ''}` : 'type it, or press Retort'}</div></div>`;
}

// 13.0 Product inventory. Opening stock (from the earlier reports) → receipts, consumption, transfers out and
// adjustments of the day → closing stock. Consumption is for a fresh mix or a treatment, into a pit; the volume the
// products add to the mud and the day's cost are worked out on the server (src/stage2/reportinventory.js).
// Interval / section of a line: a hole section of the well, or (empty) the hole section of the report.
function secLinkSel(attr, ixAttr, i, cur, d, ro) {
  const list = d.sections || [];
  const rep = list.find((x) => x.id === d.report_section_id);
  const gone = cur && !list.some((x) => x.id === Number(cur));
  return `<select ${attr}="section_id" ${ixAttr}="${i}" ${ro ? 'disabled' : ''} title="Interval / section for the RECAP"><option value="">Report section${rep ? ` (${esc(rep.label)})` : ''}</option>${list.map((x) => `<option value="${x.id}" ${Number(cur) === x.id ? 'selected' : ''}>${esc(x.label)}${x.mud_system ? ` · ${esc(x.mud_system)}` : ''}</option>`).join('')}${gone ? `<option value="${esc(cur)}" selected>Removed section</option>` : ''}</select>`;
}
// Mixing is under 14.0 Fluid inventory (build 49); the consumption put into a mix stays here.
const INV_SUBS = [['receipt', 'Products received', '+ Add product received'], ['consumption', 'Product usage', '+ Add product used'], ['transfer_out', 'Products returned', '+ Add product returned'], ['adjustment', 'Product stock adjustments', '+ Add adjustment']];
function inventoryTab(body, iv, cb) {
  const c = cb.getCheck();
  const ro = !can('edit');
  const T = iv.options.types;
  const cat = iv.catalog;
  const prod = (id) => cat.find((p) => p.product_id === Number(id));
  const groups = [...new Set(cat.map((p) => p.category || 'Other'))];
  const stockOf = (id) => { const x = c.stock.find((q) => q.product_id === Number(id)); return x ? x.closing : (prod(id) || {}).opening || 0; };
  const fq = (v) => (v === null || v === undefined ? '' : (+Number(v).toFixed(3)).toLocaleString('en-US', { maximumFractionDigits: 3 }));
  const money = (v) => (v === null || v === undefined ? '' : fmtCost(v));
  const prodSel = (i, cur) => `<select data-ik="product_id" data-ix="${i}" ${ro ? 'disabled' : ''}><option value="">Choose a product…</option>${groups.map((g) => `<optgroup label="${esc(g)}">${cat.filter((p) => (p.category || 'Other') === g).map((p) => `<option value="${p.product_id}" ${Number(cur) === p.product_id ? 'selected' : ''}>${esc(p.name)} (${esc(p.unit || 'unit')}) · ${esc(p.code)}</option>`).join('')}</optgroup>`).join('')}</select>`;
  const SUB_LABEL = { Damaged: 'Damaged (stock down)', Returned: 'Returned to stock (stock up)', Correction: 'Correction (+ or −)' };
  const subSel = (i, t) => `<select data-ik="sub_type" data-ix="${i}" ${ro ? 'disabled' : ''}><option value=""></option>${T[t.tx_type].subs.map((x) => `<option value="${esc(x)}" ${t.sub_type === x ? 'selected' : ''}>${esc(SUB_LABEL[x] || x)}</option>`).join('')}</select>`;
  const pitSel = (i, t) => `<select data-ik="pit_id" data-ix="${i}" ${ro ? 'disabled' : ''}><option value="">${iv.pits.length ? 'Choose a pit…' : 'No pits configured'}</option>${['Active', 'Suction', 'Reserve'].concat([...new Set(iv.pits.map((x) => x.pit_type).filter((x) => !['Active', 'Suction', 'Reserve'].includes(x)))]).map((ty) => {
    const list = iv.pits.filter((x) => (x.pit_type || 'Other') === ty || (!x.pit_type && ty === 'Other'));
    return list.length ? `<optgroup label="${esc(ty)}">${list.map((x) => `<option value="${x.id}" ${Number(t.pit_id) === x.id ? 'selected' : ''}>${esc(x.name)} · ${esc(x.pit_code)}</option>`).join('')}</optgroup>` : '';
  }).join('')}</select>`;
  const qty = (i, t) => `<span class="qty"><input data-ik="qty" data-ix="${i}" type="number" step="any" ${t.tx_type === 'adjustment' ? '' : 'min="0"'} value="${esc(t.qty ?? '')}" ${ro ? 'readonly' : ''} placeholder="${t.tx_type === 'adjustment' && t.sub_type === 'Correction' ? '+ / −' : '0'}"><span class="u">${esc((prod(t.product_id) || {}).unit || '')}</span></span>`;
  const txt = (i, k, v, ph = '') => `<input data-ik="${k}" data-ix="${i}" value="${esc(v ?? '')}" placeholder="${esc(ph)}" ${ro ? 'readonly' : ''}>`;
  const rm = (i) => (ro ? '' : `<button class="x" data-irm="${i}" title="Remove">×</button>`);
  const lines = (type) => iv.tx.map((t, i) => [t, i]).filter(([t]) => t.tx_type === type);
  const head = {
    receipt: `<th>Product</th><th>Source</th><th class="num">Quantity</th><th>Reference (waybill, ticket)</th><th>Remarks</th><th></th>`,
    consumption: `<th>Product</th><th>Used for</th><th>Added to</th><th>Interval / section</th><th class="num">Quantity</th><th class="num">${uh('Volume added', 'volume')}</th><th class="num">Cost</th><th>Remarks</th><th></th>`,
    transfer_out: `<th>Product</th><th>To</th><th class="num">Quantity</th><th>Reference (destination, ticket)</th><th>Remarks</th><th></th>`,
    adjustment: `<th>Product</th><th>Reason</th><th class="num">Quantity</th><th>Remarks</th><th></th>`,
  };
  const row = {
    receipt: (t, i) => `<td>${prodSel(i, t.product_id)}</td><td>${subSel(i, t)}</td><td class="num">${qty(i, t)}</td><td>${txt(i, 'reference', t.reference)}</td><td>${txt(i, 'remarks', t.remarks)}</td><td>${rm(i)}</td>`,
    consumption: (t, i) => `<td>${prodSel(i, t.product_id)}</td><td>${subSel(i, t)}</td><td>${sysSel(i, t)}</td><td>${secLinkSel('data-ik', 'data-ix', i, t.section_id, iv, ro)}</td><td class="num">${qty(i, t)}</td><td class="num calc" data-iv="${i}"></td><td class="num calc" data-ic="${i}"></td><td>${txt(i, 'remarks', t.remarks)}</td><td>${rm(i)}</td>`,
    transfer_out: (t, i) => `<td>${prodSel(i, t.product_id)}</td><td>${subSel(i, t)}</td><td class="num">${qty(i, t)}</td><td>${txt(i, 'reference', t.reference)}</td><td>${txt(i, 'remarks', t.remarks)}</td><td>${rm(i)}</td>`,
    adjustment: (t, i) => `<td>${prodSel(i, t.product_id)}</td><td>${subSel(i, t)}</td><td class="num">${qty(i, t)}</td><td>${txt(i, 'remarks', t.remarks)}</td><td>${rm(i)}</td>`,
  };
  // Consumption into the Active or the Reserve system, its volume split over the tanks of that system (14.0 tank status
  // on this report). The split is kept as the quantity put into each tank; it is typed as volume when the product's
  // pack size and density give its volume, else as quantity.
  const tanks = cb.tanks ? cb.tanks() : [];
  iv.flInfo = cb.fluid ? cb.fluid() : null; iv.flTanks = tanks; iv.cbRef = cb;
  const tankOf = (id) => tanks.find((x) => x.id === Number(id));
  const tanksIn = (sys) => tanks.filter((x) => x.system === sys);
  const SYS = [['active', 'Active system'], ['reserve', 'Reserve system']];
  const unitVol = (p) => { if (!p || !p.pack) return null; if (p.pack.kind === 'volume') return p.pack.si; return p.density ? p.pack.si / p.density : null; };
  for (const t of iv.tx) {
    if (t.tx_type !== 'consumption') continue;
    if (!Array.isArray(t.dist)) t.dist = t.pit_id ? [{ pit_id: t.pit_id, qty: t.qty }] : [];
    if (!t.system) { const k = t.dist.map((d) => tankOf(d.pit_id)).find(Boolean); t.system = k ? k.system : 'active'; }
  }
  const mixes = iv.mixes || (iv.mixes = []);
  // A mix saved with a mix tank (before version 42): what was left in the mix tank becomes a row into that tank, and a
  // calculated hole fill is taken from it; the mix is then shared like any other. Tank volumes stay the same.
  if (!can('edit') ? false : mixes.some((m) => m.tank)) {
    const names = [];
    for (const m of mixes) {
      if (!m.tank) continue;
      const r = ((c && c.mixes) || []).find((x) => x.id === m.id) || {};
      m.transfers = (m.transfers || []).filter((t) => Number(t.to) !== Number(m.tank));
      for (const t of m.transfers) if (t.to === 'hole' && !t.via) t.via = m.tank;
      const left = r.left_m3 === undefined ? null : r.left_m3;
      if (left === null || left > 1e-6) { const x = tankOf(m.tank); m.transfers.unshift({ to: m.tank, volume_m3: left, mud_type: m.mud_type || (x && x.fluid_type) || null, mw_kgm3: m.mw_kgm3 ?? null }); }
      if (m.transfers.some((t) => t.to === 'hole' && t.auto) && cb.setFill) cb.setFill(String(m.tank));
      for (const t of iv.tx) if (t.tx_type === 'consumption' && t.mix_id === m.id) t.dist = [];
      names.push(m.name); m.tank = null;
    }
    if (names.length) { setTimeout(() => { toast(`Mixing: ${names.join(', ')} no longer has a mix tank; what was left in it is now a row into that tank. Check the volume balance and save.`); cb.changed(false); }, 0); }
  }
  const mixOf = (id) => mixes.find((m) => m.id === id);
  // Every consumption goes into a mix of its system (Active or Reserve): the volume mixed is shared into the tanks and
  // the hole under Mixing, and the products follow in proportion to the volume each receives.
  const addMix = (sys) => {
    const base = sys === 'reserve' ? 'Reserve mix' : 'Active mix';
    let name = base; let n = 2; while (mixes.some((m) => String(m.name).toLowerCase() === name.toLowerCase())) name = `${base} ${n++}`;
    const m = { id: newMixId(), name, system: sys, tank: null, target_m3: null, water_m3: null, base_m3: null, owr_oil: null, owr_water: null, remarks: null, mud_type: (iv.mudTypes || [])[0] || null, mw_kgm3: null, transfers: [] };
    mixes.push(m); return m;
  };
  const ensureMix = (sys) => mixes.find((m) => m.system === sys) || addMix(sys);
  const putInMix = (t, m) => { t.mix_id = m.id; t.system = m.system; t.dist = []; };
  const sysSel = (i, t) => {
    const m = t.mix_id ? mixOf(t.mix_id) : null;
    const cur = m ? m.system : t.mix_id ? null : t.system;
    return `<select data-isys="${i}" class="fl-role ${esc(cur || '')}" ${ro ? 'disabled' : ''} title="The product addition volume goes into the mix of this system (Volume transaction → Mixing), shared into its tanks and the hole">${!cur ? '<option value="" selected>Choose…</option>' : ''}${[['active', 'Active'], ['reserve', 'Reserve']].map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  };
  const vIn = (m3) => { const v = dn(m3, 'volume'); return v === '' || v === null || v === undefined ? '' : String(+Number(v).toFixed(4)); };
  const vol3 = (m3) => `${dv(m3, 'volume', 3) || '0'} ${ul('volume')}`;
  const ivDistRow = (t, i) => {
    const p = prod(t.product_id); const uv = unitVol(p);
    const vol = uv && Number(t.qty) > 0 ? ` · ${esc(vol3(Number(t.qty) * uv))}` : '';
    if (t.mix_id) {
      const m = mixOf(t.mix_id);
      const into = m ? (m.transfers || []).filter((x) => x.to && Number(x.volume_m3) > 0).map((x) => (x.to === 'hole' ? 'the hole' : (tankOf(x.to) || {}).name)).filter(Boolean) : [];
      return `<tr class="fl-dist" data-ix="${i}"><td></td><td colspan="7"><div class="fl-dist-box"><span class="fl-dist-h">${m ? `Product addition volume goes into <b>${esc(m.name)}</b>${vol}${into.length ? `, shared into ${into.map((n) => `<b>${esc(n)}</b>`).join(', ')}` : ''}` : 'The mix of this line has been removed: choose Active or Reserve under Added to.'}</span> <button class="btn sm" type="button" data-gomix="1">Open Mixing</button></div></td><td></td></tr>`;
    }
    const ds = (t.dist || []).filter((d) => d && d.pit_id);
    return `<tr class="fl-dist" data-ix="${i}"><td></td><td colspan="7"><div class="fl-dist-box"><span class="fl-dist-h">${ds.length ? `Put into ${ds.map((d) => `<b>${esc((tankOf(d.pit_id) || {}).name || 'a removed tank')}</b>${uv && Number(d.qty) > 0 ? ` ${esc(vol3(Number(d.qty) * uv))}` : ''}`).join(', ')} (saved before Mixing).` : 'Not in a mixing tank yet.'} Choose Active or Reserve under Added to.</span></div></td><td></td></tr>`;
  };
  if (!INV_SUBS.some((x) => x[0] === iv.sub)) iv.sub = 'consumption';
  const sub = iv.sub;
  const L = lines(sub);
  const subName = (INV_SUBS.find((x) => x[0] === sub) || INV_SUBS[1]);
  body.innerHTML = `${secHead('2.13', `<span class="muted sec-sub">${cat.length} products · opening stock ${iv.prev_report_no ? `from report #${esc(iv.prev_report_no)}` : 'is zero (first report)'}</span>`)}
    <div id="txPick"></div>
    ${iv.legacy ? '<div class="notice">The product lines of this report were entered on the old product usage screen: they are shown here as products received, used and returned. Choose fresh mix or treatment and Active or Reserve (Added to) for each product used, then save.</div>' : ''}
    ${!cat.length ? '<div class="notice">No products for this well yet. Assign products in Products and people → Master inventory (or import the product list).</div>' : ''}
    <div class="checks"><table class="edit inv-table" id="ivT"><thead><tr>${head[sub]}</tr></thead><tbody>
      ${L.map(([t, i]) => `<tr data-ix="${i}" ${sub === 'consumption' ? 'class="fl-rc"' : ''}>${row[sub](t, i)}</tr>${sub === 'consumption' ? ivDistRow(t, i) : ''}`).join('') || `<tr><td colspan="9" class="empty">No ${esc(subName[1].toLowerCase())} on this report yet.</td></tr>`}</tbody></table></div>
    ${ro ? '' : `<div class="toolbar" style="margin-top:8px"><button class="btn sm primary" id="ivAdd" ${cat.length ? '' : 'disabled'}>${esc(subName[2])}</button></div>`}
    <div id="txToday"></div>
    ${foldBox(iv, 'stock', 'Product stock: opening to closing', '<div class="checks" id="ivStock"></div>', { open: true })}
    ${foldBox(iv, 'vol', "Today's cost and volume added to the mud", '<div class="pump-kpis" id="ivKpis"></div><div class="checks" id="ivPits"></div>', { id: 'ivKpiSum' })}
    <ul class="hint" style="line-height:1.6">
      <li>Closing stock = opening stock + receipts − consumption − transfers out ± adjustments. The opening stock is the closing stock of the previous report; changing an earlier report changes the stock of the reports after it.</li>
      <li>Volume added: a product packed by volume (drum, tote: "55 gal drum") adds its volume; a product packed by weight ("100 lb sack", "25 kg") adds weight ÷ density, with the density from the product's density or SG × 1000. Pack size and SG come from Products and people → Master inventory.</li>
      <li>Added to: Active or Reserve. The product addition volume goes into the mix of that system automatically, and shows under Volume transaction → Mixing as weighting material or product volume. The first consumption of a system makes its mix. Products can also be added to a mix right there: they come back here as consumption lines.</li>
      <li>Cost = quantity consumed × unit price (the well's price, else the master price). The price is kept with each saved line. Daily and cumulative cost at the top of the report follow the consumption.</li>
      <li>Mixing (Volume transaction → Mixing): set the volume to mix, the mud type and the mud weight, type the water and the base fluid; volume mixed = weighting material + products + water + base fluid (weight ÷ density, or the liquid volume). Then put all of the volume mixed into tanks of the Active or Reserve system and the hole (each row with its status, mud type and mud weight): volume mixed = into tanks + into the hole. Each tank receives its share of the water, the base fluid and the products in proportion to the volume it gets; the share of the hole goes through the Active pit it is filled from (with a calculated hole, it is today's hole fill). The bar on each mix and the Hole volume and Volume mixed cards at the top show at once whether the volume balances.</li>
      <li>Interval / section: the hole section a consumption is for, used by the RECAP (interval cumulative usage). Left on "Report section", the line follows the hole section of the report.</li>
    </ul>`;
  inventoryRefresh(body, iv, c);
  bindFolds(body, iv);
  if (cb.txn) cb.txn();
  $$('[data-gomix]', body).forEach((b) => { b.onclick = () => { if (cb.openMix) cb.openMix(); }; });
  if ($('#ivAdd', body)) $('#ivAdd', body).onclick = () => {
    const last = [...iv.tx].reverse().find((t) => t.tx_type === sub);
    const nt = { tx_type: sub, sub_type: last ? last.sub_type : T[sub].subs[0], product_id: null, qty: null, section_id: sub === 'consumption' && last ? last.section_id || null : null, reference: null, remarks: null };
    if (sub === 'consumption') {
      // Into the same mix as the last consumption, else the mixing tank of its system (made when there is none).
      const lm = last && last.mix_id ? mixOf(last.mix_id) : null;
      putInMix(nt, lm || ensureMix(last && last.system === 'reserve' ? 'reserve' : 'active'));
    }
    iv.tx.push(nt);
    cb.changed(true).then(() => { const sels = $$('#ivT [data-ik="product_id"]', body); if (sels.length) sels[sels.length - 1].focus(); });
  };
  $$('[data-irm]', body).forEach((b) => { b.onclick = () => { if (!askDelete('this line')) return; iv.tx.splice(Number(b.dataset.irm), 1); cb.changed(true); }; });
  $$('[data-ik]', body).forEach((el) => {
    const ev = el.tagName === 'SELECT' ? 'change' : 'input';
    el.addEventListener(ev, () => {
      const t = iv.tx[Number(el.dataset.ix)];
      const k = el.dataset.ik;
      t[k] = ['qty', 'product_id', 'pit_id', 'section_id'].includes(k) ? (el.value === '' ? null : Number(el.value)) : (el.value === '' ? null : el.value);
      if (k === 'product_id') { const u = el.closest('tr').querySelector('.qty .u'); if (u) u.textContent = (prod(t.product_id) || {}).unit || ''; }
      if (t.tx_type === 'consumption' && Array.isArray(t.dist)) {
        // The volume column follows the product (volume or quantity); one tank takes the whole quantity.
        if (k === 'product_id') { cb.changed(true); return; }
        if (k === 'qty' && t.dist.length === 1) t.dist[0].qty = t.qty;
      }
      cb.changed(false);
    });
  });
  $$('[data-isys]', body).forEach((el) => { el.addEventListener('change', () => {
    const t = iv.tx[Number(el.dataset.isys)];
    if (!el.value) return;
    const cur = t.mix_id ? mixOf(t.mix_id) : null;
    if (!cur || cur.system !== el.value) putInMix(t, ensureMix(el.value));
    t.sub_type = t.sub_type || 'Fresh mix';
    cb.changed(true);
  }); });
  void stockOf; void fq; void money; void pitSel; void vIn;
}

// 13.0 Mixing: a volume of new mud built in one tank. Volume mixed = weighting material + products (from the
// consumption put into the mix) + water + base fluid; then transferred to tanks of the Active or Reserve system. The
// figures come back from the server checks (src/stage2/mixing.js); the water, base fluid and transfers are 14.0 lines.
const MIX_SYS = [['active', 'Active system'], ['reserve', 'Reserve system']];
let mixSeq = 0;
const newMixId = () => `m${Date.now().toString(36)}${(mixSeq++).toString(36)}`;
// Mud types offered for a tank: the usual ones, the mud type of the report header and the whole mud of the well.
const MUD_TYPES = ['OBM', 'SBM', 'WBM', 'Spud mud', 'KCl polymer', 'Salt saturated polymer', 'Low solids non-dispersed', 'Brine', 'Hi-vis pill', 'Water', 'Base oil'];
// Pit the share of the hole goes through: the 14.0 fill pit when it is an Active pit, else an Active tank the mix goes
// into, else the first Active tank.
// The hole is filled from the Active system by default: its share goes through the pit that fills the hole in 14.0.
function mixVia() { return 'active'; }
// The hole row of a mix: the calculated hole fill rounded to the nearest whole number (bbl or m³ as shown), so the rows
// add up to the volume mixed without decimals; the hole takes its exact volume from the 14.0 fill pit, which keeps (or
// gives) the fraction, less than half a unit: the fill pit still ends at the whole number typed in 13.0. Rounded up when
// the fill pit holds too little to give the fraction (spare_m3: its opening and what the mixes put into it).
const mixHoleVol = (v, spare = Infinity) => {
  if (!(Number(v) > 0)) return 0;
  const d = Number(dn(v, 'volume'));
  const near = cv(Math.round(d), 'volume');
  return near >= v - 1e-9 || spare >= v - near - 1e-9 ? near : cv(Math.ceil(d - 1e-6), 'volume');
};
// What the 14.0 fill pit holds for the hole fraction: its opening and the mix rows into it (not the hole rows).
const mixFillSpare = (mixes, tanks, fi) => {
  const fp = mixFillPit(tanks, fi);
  if (!fp) return 0;
  return (Number(fp.opening_m3) || 0) + (mixes || []).reduce((a, m) => a + (m.transfers || []).filter((t) => t.to !== 'hole' && Number(t.to) === fp.id).reduce((b, t) => b + (Number(t.volume_m3) || 0), 0), 0);
};
// The pit the hole of the Active system goes through: the 14.0 fill pit.
// A fill from the Active or the Reserve system (14.0): the first tank of that system (an Active pit first).
const mixFillPit = (tanks, fi) => {
  const k = (fi || {}).fill_loc;
  if (typeof k === 'string' && k.startsWith('sys:')) { const s = k.slice(4); const L = tanks.filter((x) => x.system === s); return (s === 'active' && L.find((x) => x.pit_type === 'Active')) || L[0] || null; }
  return tanks.find((x) => x.key === k) || null;
};
// Products of a mix: the 13.0 consumption lines put into it, edited here (product from the well's product list with
// its stock, quantity, fresh mix or treatment); volume and stock left come from the checks (mixRefresh).
function mixProdTable(iv, m, ro, prodRo) {
  const cat = iv.catalog || [];
  const groups = [...new Set(cat.map((p) => p.category || 'Other'))];
  const ck = iv.cbRef && iv.cbRef.getCheck ? iv.cbRef.getCheck() : null;
  const stockOf = (id) => { const x = ck && (ck.stock || []).find((q) => q.product_id === Number(id)); return x ? x.closing : null; };
  const fq = (v) => (v === null || v === undefined ? '' : (+Number(v).toFixed(3)).toLocaleString('en-US', { maximumFractionDigits: 3 }));
  const rows = iv.tx.map((t, i) => [t, i]).filter(([t]) => t.tx_type === 'consumption' && t.mix_id === m.id);
  const sel = (i, cur) => `<select data-mpp="${i}" ${ro ? 'disabled' : ''} style="min-width:200px"><option value="">Choose a product…</option>${groups.map((g) => `<optgroup label="${esc(g)}">${cat.filter((p) => (p.category || 'Other') === g).map((p) => { const s0 = stockOf(p.product_id); return `<option value="${p.product_id}" ${Number(cur) === p.product_id ? 'selected' : ''}>${esc(p.name)} (${esc(p.unit || 'unit')})${s0 !== null ? ` · stock ${esc(fq(s0))}` : ''}</option>`; }).join('')}</optgroup>`).join('')}</select>`;
  if (!rows.length) return prodRo ? '<div class="muted small">No products in this mix yet: add them in Daily product usage (Added to: Active or Reserve, and this mix).</div>'
    : '<div class="muted small">No products in this mix yet: add them below (from the product stock), or in Daily product usage with Added to: Active or Reserve.</div>';
  // 14.0: read only; the quantity is changed in 13.0 Product inventory only.
  if (prodRo) return `<table class="compact fl-dist-t mix-prod"><thead><tr><th>Product</th><th>Used for</th><th class="num">Quantity</th><th class="num">${uh('Volume', 'volume')}</th><th class="num">Stock left</th></tr></thead><tbody>
    ${rows.map(([t, i]) => { const p = cat.find((x) => x.product_id === Number(t.product_id)); return `<tr><td>${esc(p ? p.name : 'Product not chosen')}</td><td>${esc(t.sub_type || 'Fresh mix')}</td>
      <td class="num" title="Change the quantity in Daily product usage"><b>${esc(fq(t.qty) || '0')}</b> <span class="u">${esc((p || {}).unit || '')}</span></td>
      <td class="num calc" data-mpv="${i}"></td><td class="num calc" data-mps="${i}"></td></tr>`; }).join('')}</tbody></table>`;
  return `<table class="compact fl-dist-t mix-prod"><thead><tr><th>Product</th><th>Used for</th><th class="num">Quantity</th><th class="num">${uh('Volume', 'volume')}</th><th class="num">Stock left</th><th></th></tr></thead><tbody>
    ${rows.map(([t, i]) => { const p = cat.find((x) => x.product_id === Number(t.product_id)); return `<tr><td>${sel(i, t.product_id)}</td>
      <td><select data-mpt="${i}" ${ro ? 'disabled' : ''}>${['Fresh mix', 'Treatment'].map((x) => `<option ${(t.sub_type || 'Fresh mix') === x ? 'selected' : ''}>${x}</option>`).join('')}</select></td>
      <td class="num"><span class="qty"><input data-mpq="${i}" type="number" step="any" min="0" value="${esc(t.qty ?? '')}" ${ro ? 'readonly' : ''} placeholder="0" style="width:80px"><span class="u">${esc((p || {}).unit || '')}</span></span></td>
      <td class="num calc" data-mpv="${i}"></td><td class="num calc" data-mps="${i}"></td><td>${ro ? '' : `<button class="x" type="button" data-mprm="${i}" title="Take this product out of the mix (and out of Daily product usage)">×</button>`}</td></tr>`; }).join('')}</tbody></table>`;
}
// Date and time a line is entered on screen (kept with the line when the report is saved).
const nowStamp = () => { const d = new Date(); const p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
// Big Active / Reserve choice cards (14.0 daily losses), with the volume of each system now.
const sysCards = (attr, cur, tot, n, label) => ['active', 'reserve'].map((s) => `<button type="button" class="fill-card ${s} ${cur === s ? 'on' : ''}" ${attr}="${s}" ${n(s) ? '' : 'disabled'}>
  <span class="fc-k">${cur === s ? '✔ ' : ''}${esc(label(s))}</span><span class="fc-v">${esc(dv(tot(s), 'volume', 1) || '0')} <small>${esc(ul('volume'))}</small></span><span class="fc-s">${n(s)} tank${n(s) === 1 ? '' : 's'} · volume now</span></button>`).join('');
const tankOpt = (x, cur, val = x.key) => `<option value="${esc(val)}" ${String(cur) === String(val) ? 'selected' : ''}>${esc(x.name)}${x.code ? ` · ${esc(x.code)}` : ''} — ${esc(dv(x.closing_m3, 'volume', 1) || '0')}${x.capacity_m3 > 0 ? ` of ${esc(dv(x.capacity_m3, 'volume', 1))}` : ''} ${esc(ul('volume'))}</option>`;
function mixPanelHtml(iv, tanks, ro, opt = {}) {
  const mixes = iv.mixes;
  const fi = iv.flInfo || {};
  const vIn = (m3) => { if (m3 === null || m3 === undefined || m3 === '') return ''; const v = dn(m3, 'volume'); return v === '' || v === null || v === undefined ? '' : String(+Number(v).toFixed(4)); };
  const mwIn = (kgm3) => (kgm3 === null || kgm3 === undefined || kgm3 === '' ? '' : String(+Number(dn(kgm3, 'mud_weight')).toFixed(3)));
  const tankName = (x) => `${x.name}${x.code ? ` · ${x.code}` : ''}${x.pit_type ? ` (${x.pit_type})` : ''}`;
  const types = [...new Set([...MUD_TYPES, ...(iv.mudTypes || []), ...tanks.map((x) => x.fluid_type)].filter(Boolean))];
  // Mud type: a list; "Other…" gives a box to type one.
  const mudSel = (attr, cur, other) => (other
    ? `<span style="display:inline-flex;gap:4px"><input ${attr} data-mtother="1" value="${esc(cur || '')}" placeholder="Mud type" style="width:120px" ${ro ? 'readonly' : ''}>${ro ? '' : `<button class="btn sm" type="button" ${attr.replace(/data-(\w+)=/, 'data-$1list=')} title="Back to the list">List</button>`}</span>`
    : `<select ${attr} ${ro ? 'disabled' : ''} style="min-width:120px"><option value="">Mud type…</option>${[...types, ...(cur && !types.includes(cur) ? [cur] : [])].map((x) => `<option value="${esc(x)}" ${cur === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}<option value="__other">Other…</option></select>`);
  const mwBox = (attr, v) => `<span class="qty"><input ${attr} type="number" step="any" min="0" value="${esc(mwIn(v))}" ${ro ? 'readonly' : ''} placeholder="0" style="width:72px"><span class="u">${esc(ul('mud_weight'))}</span></span>`;
  const destSel = (k, j, m, cur) => {
    const grp = (sys, label) => { const list = tanks.filter((x) => x.system === sys); return list.length ? `<optgroup label="${esc(label)}">${list.map((x) => `<option value="${x.id}" ${Number(cur) === x.id ? 'selected' : ''} ${x.status === 'Out of service' && Number(cur) !== x.id ? 'disabled' : ''}>${esc(tankName(x))}${x.status === 'Out of service' ? ' – out of service' : ''}</option>`).join('')}</optgroup>` : ''; };
    const gone = cur && cur !== 'hole' && !tanks.some((x) => x.id === Number(cur));
    return `<select data-mxtk="${k}:${j}" ${ro ? 'disabled' : ''} class="${!cur || gone ? 'warn' : ''}"><option value="" ${!cur ? 'selected' : ''}>Tank… (choose)</option>${gone ? `<option value="${esc(cur)}" selected>Tank no longer on the well – choose another</option>` : ''}${grp('active', 'Active system')}${grp('reserve', 'Reserve system')}<optgroup label="Hole"><option value="hole" ${cur === 'hole' ? 'selected' : ''}>Hole${fi.auto ? ' (what the well takes today)' : ''}</option></optgroup></select>`;
  };
  // Status of a receiving tank on this report (Active or Reserve, as in 14.0); for the hole, the pit it is filled from.
  const statusSel = (k, j, x) => (x ? `<select data-mxts="${k}:${j}" class="fl-role ${esc(x.system)}" ${ro ? 'disabled' : ''} title="Status of ${esc(x.name)} on this report (changes it for the whole report)">${MIX_SYS.map(([v]) => `<option value="${v}" ${x.system === v ? 'selected' : ''}>${v === 'active' ? 'Active' : 'Reserve'}</option>`).join('')}</select>` : '<span class="muted small">–</span>');
  const viaSel = (k, j, t) => {
    // A calculated hole: the source of 14.0 (Hole volume), one choice for the report, changed here or there.
    if (fi.auto && t.auto) {
      const src = fi.fill_loc || 'sys:active'; const o = (v, l) => `<option value="${esc(v)}" ${src === v ? 'selected' : ''}>${esc(l)}</option>`;
      return `<span class="small muted">from</span> <select data-mxvia="${k}:${j}" ${ro ? 'disabled' : ''} title="Where the rest of the mud for the hole comes from, after this mix (the same choice as under Hole volume)">${o('sys:active', 'Active system')}${tanks.some((x) => x.system === 'reserve') ? o('sys:reserve', 'Reserve system') : ''}<optgroup label="One tank only">${tanks.filter((x) => x.status !== 'Out of service' || src === x.key).map((x) => o(x.key, x.name)).join('')}</optgroup></select>`;
    }
    const act = tanks.filter((x) => x.system === 'active');
    return `<span class="small muted">from</span> <select data-mxvia="${k}:${j}" ${ro ? 'disabled' : ''} title="The hole is filled from the Active system (through the pit that fills the hole), or from one Active pit"><option value="active" ${t.via === 'active' || !t.via ? 'selected' : ''}>Active system</option><optgroup label="One Active pit">${act.map((x) => `<option value="${x.id}" ${Number(t.via) === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup></select>`;
  };
  const vol = (k, key, v) => `<span class="qty"><input data-mxk="${key}" data-mx="${k}" type="number" step="any" min="0" value="${esc(vIn(v))}" ${ro ? 'readonly' : ''} placeholder="0"><span class="u">${esc(ul('volume'))}</span></span>`;
  const card = (m, k) => `<div class="panel mix-card" data-mixcard="${k}">
      <div class="toolbar" style="gap:10px;align-items:flex-end;flex-wrap:wrap;margin:0 0 8px">
        <div class="field"><label>Mix</label><input data-mxs="name" data-mx="${k}" value="${esc(m.name || '')}" ${ro ? 'readonly' : ''} style="width:160px"></div>
        <div class="field"><label>Mixed for</label><select data-mxs="system" data-mx="${k}" class="fl-role ${esc(m.system)}" ${ro ? 'disabled' : ''} title="Consumption added to this system goes into this mix">${MIX_SYS.map(([v, l]) => `<option value="${v}" ${m.system === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
        <div class="field"><label>Mud type</label>${mudSel(`data-mxmt="${k}"`, m.mud_type, m._other)}</div>
        <div class="field"><label>Mud weight</label>${mwBox(`data-mxmw="${k}"`, m.mw_kgm3)}</div>
        <div class="field"><label>Volume to mix</label>${vol(k, 'target_m3', m.target_m3)}</div>
        <span class="spacer"></span>${ro ? '' : `<button class="btn sm danger" type="button" data-mxrm="${k}">Remove mix</button>`}
      </div>
      <div data-mxbar="${k}"></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(440px,1fr));gap:14px;align-items:start">
        <div>
          <table class="data compact mix-calc"><tbody>
            <tr><td>Weighting material <span class="muted small">(product usage put into this mix)</span></td><td class="num calc" data-mxv="${k}:weight_m3"></td></tr>
            <tr><td>Products <span class="muted small">(product usage put into this mix)</span></td><td class="num calc" data-mxv="${k}:product_m3"></td></tr>
            <tr><td>Water</td><td class="num in">${vol(k, 'water_m3', m.water_m3)}</td></tr>
            <tr><td>Base fluid</td><td class="num in">${vol(k, 'base_m3', m.base_m3)}</td></tr>
            <tr class="tot"><td><b>Volume mixed</b></td><td class="num calc" data-mxv="${k}:mixed_m3"></td></tr>
            <tr><td>Volume to mix</td><td class="num calc" data-mxv="${k}:target_m3"></td></tr>
            <tr><td>Difference (mixed − to mix)</td><td class="num calc" data-mxv="${k}:diff_m3"></td></tr>
          </tbody></table>
          <div class="toolbar" style="gap:6px;align-items:center;flex-wrap:wrap;margin-top:6px">
            <span class="small">Oil : water</span><input data-mxn="owr_oil" data-mx="${k}" type="number" min="0" step="any" value="${esc(m.owr_oil ?? '')}" placeholder="80" style="width:56px" ${ro ? 'readonly' : ''}>
            <span>:</span><input data-mxn="owr_water" data-mx="${k}" type="number" min="0" step="any" value="${esc(m.owr_water ?? '')}" placeholder="20" style="width:56px" ${ro ? 'readonly' : ''}>
            ${ro ? '' : `<button class="btn sm" type="button" data-mxup="${k}" title="Water and base fluid for what is left of the volume to mix after the products and weighting material, split by the oil : water ratio">Make up to volume to mix</button>`}
          </div>
          <div class="muted small" data-mxowr="${k}"></div>
        </div>
        <div>
          <div class="fl-dist-h" style="margin-bottom:4px">Products in this mix <span class="muted small">(from Daily product usage)</span></div>
          ${mixProdTable(iv, m, ro, opt.prodRo)}
          ${opt.prodRo ? `<button class="btn sm" type="button" data-mxgo13="${k}" style="margin-top:6px" title="The products and their quantities are changed in Daily product usage only">✎ Change products or quantities in Daily product usage</button>` : ro ? '' : `<button class="btn sm" type="button" data-mxprod="${k}" style="margin-top:6px" ${(iv.catalog || []).length ? '' : 'disabled title="No products for this well (Master inventory)"'}>+ Add a product to this mix</button>`}
        </div>
      </div>
      <div class="fl-dist-h" style="margin:10px 0 4px">Put the volume mixed into tanks of the Active or Reserve system and the hole</div>
      <table class="compact fl-dist-t"><thead><tr><th>Into</th><th>Status</th><th>Mud type</th><th class="num">${uh('Mud weight', 'mud_weight')}</th><th class="num">${uh('Volume', 'volume')}</th><th></th></tr></thead><tbody>
        ${(m.transfers || []).map((t, j) => {
          const hole = t.to === 'hole';
          const x = hole ? null : tanks.find((y) => y.id === Number(t.to));
          const autoHole = hole && t.auto;
          return `<tr><td>${destSel(k, j, m, t.to)}</td><td>${hole ? viaSel(k, j, t) : statusSel(k, j, x)}</td><td>${mudSel(`data-mxtmt="${k}:${j}"`, t.mud_type, t._other)}</td><td class="num">${mwBox(`data-mxtmw="${k}:${j}"`, t.mw_kgm3)}</td>
          <td class="num"><span class="qty"><input data-mxtv="${k}:${j}" type="number" step="any" min="0" value="${esc(vIn(t.volume_m3))}" ${ro || autoHole ? 'readonly' : ''} ${autoHole ? 'title="Calculated hole fill of this report (1.0 to 5.0), from the pit chosen"' : ''} placeholder="0"><span class="u">${esc(ul('volume'))}</span></span></td>
          <td>${ro ? '' : `<button class="x" type="button" data-mxtrm="${k}:${j}" title="Remove">×</button>`}</td></tr>`;
        }).join('') || '<tr><td colspan="6" class="muted">Nothing put into a tank or the hole yet.</td></tr>'}
      </tbody></table>
      <div data-mxhnote="${k}"></div>
      <div class="fl-dist-foot">${ro ? '' : `<button class="btn sm" type="button" data-mxtadd="${k}">+ Tank</button><button class="btn sm" type="button" data-mxhole="${k}" title="Part of the volume mixed goes into the hole">+ Hole</button>`}<span data-mxtsum="${k}"></span><span class="spacer"></span><button class="btn sm" type="button" data-mxbal="${k}" title="Every check of this mix, and the volume balance of this report">Check volume balance</button></div>
      <div data-mxbalbox="${k}"></div>
    </div>`;
  return `<div id="mixBox">${mixes.length ? mixes.map(card).join('') : '<div class="empty">No mix on this report. Add a consumption (Added to: Active or Reserve), or add a mix here; set the volume to mix, the water and the base fluid, then put the volume mixed into the tanks and the hole.</div>'}
    ${ro ? '' : '<div class="toolbar" style="margin-top:8px"><button class="btn sm primary" id="mixAdd" type="button">+ Add a mix</button></div>'}</div>`;
}
function bindMixPanel(body, iv, tanks, cb) {
  const mixes = iv.mixes;
  const fiNow = () => (cb.fluid ? cb.fluid() : {});
  const ix = (s) => s.split(':').map(Number);
  if ($('#mixAdd', body)) $('#mixAdd', body).onclick = () => {
    mixes.push({ id: newMixId(), name: `Mix ${mixes.length + 1}`, system: 'active', tank: null, target_m3: null, water_m3: null, base_m3: null, owr_oil: null, owr_water: null, mud_type: iv.mudTypes && iv.mudTypes[0] ? iv.mudTypes[0] : null, mw_kgm3: null, transfers: [] });
    cb.changed(true);
  };
  $$('[data-mxs]', body).forEach((el) => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
    const m = mixes[Number(el.dataset.mx)];
    if (el.dataset.mxs === 'name') { m.name = el.value; cb.changed(false); return; }
    m.system = el.value;
    for (const t of iv.tx) if (t.tx_type === 'consumption' && t.mix_id === m.id) t.system = m.system;
    cb.changed(true);
  }));
  // Mud type and mud weight of the mix: the tanks that had the mix's value (or none) take the new one.
  const setMud = (m, key, v) => { const old = m[key]; m[key] = v; for (const t of m.transfers || []) if (t[key] === null || t[key] === undefined || t[key] === '' || t[key] === old) t[key] = v; };
  $$('[data-mxmt]', body).forEach((el) => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
    const m = mixes[Number(el.dataset.mxmt)];
    if (el.value === '__other') { m._other = true; setMud(m, 'mud_type', null); cb.changed(true); return; }
    setMud(m, 'mud_type', el.value || null); cb.changed(el.tagName === 'SELECT');
  }));
  $$('[data-mxmtlist]', body).forEach((b) => { b.onclick = () => { delete mixes[Number(b.dataset.mxmtlist)]._other; cb.changed(true); }; });
  $$('[data-mxmw]', body).forEach((el) => el.addEventListener('change', () => { setMud(mixes[Number(el.dataset.mxmw)], 'mw_kgm3', cv(el.value, 'mud_weight')); cb.changed(true); }));
  $$('[data-mxtmt]', body).forEach((el) => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
    const [k, j] = ix(el.dataset.mxtmt); const t = mixes[k].transfers[j];
    if (el.value === '__other') { t._other = true; t.mud_type = null; cb.changed(true); return; }
    t.mud_type = el.value || null; cb.changed(false);
  }));
  $$('[data-mxtmtlist]', body).forEach((b) => { b.onclick = () => { const [k, j] = ix(b.dataset.mxtmtlist); delete mixes[k].transfers[j]._other; cb.changed(true); }; });
  $$('[data-mxtmw]', body).forEach((el) => el.addEventListener('input', () => { const [k, j] = ix(el.dataset.mxtmw); mixes[k].transfers[j].mw_kgm3 = cv(el.value, 'mud_weight'); cb.changed(false); }));
  $$('[data-mxk]', body).forEach((el) => el.addEventListener('input', () => {
    const m = mixes[Number(el.dataset.mx)];
    m[el.dataset.mxk] = el.value === '' ? null : cv(el.value, 'volume');
    cb.changed(false);
  }));
  $$('[data-mxn]', body).forEach((el) => el.addEventListener('input', () => { mixes[Number(el.dataset.mx)][el.dataset.mxn] = el.value === '' ? null : Number(el.value); cb.changed(false); }));
  $$('[data-mxrm]', body).forEach((b) => { b.onclick = () => {
    const m = mixes[Number(b.dataset.mxrm)];
    const n = iv.tx.filter((t) => t.mix_id === m.id).length;
    if (!askDelete(`the mix "${m.name}"${n ? ` (its ${n} product line${n > 1 ? 's' : ''} stay in Consumption: choose Active or Reserve again)` : ''}`)) return;
    mixes.splice(Number(b.dataset.mxrm), 1);
    cb.changed(true);
  }; });
  $$('[data-mxup]', body).forEach((b) => { b.onclick = () => {
    const m = mixes[Number(b.dataset.mxup)];
    const r = ((cb.getCheck().mixes) || []).find((x) => x.id === m.id);
    if (!(m.target_m3 > 0)) { toast('Enter the volume to mix first.', true); return; }
    const left = m.target_m3 - (r ? r.weight_m3 + r.product_m3 : 0);
    if (!(left > 0)) { toast('The products and weighting material already make up the volume to mix.', true); return; }
    const oil = m.owr_oil; const water = m.owr_water;
    if (oil !== null && oil !== undefined && water !== null && water !== undefined && oil + water > 0) { m.base_m3 = left * oil / (oil + water); m.water_m3 = left * water / (oil + water); }
    else if (m.base_m3 > 0 && !(m.water_m3 > 0)) m.base_m3 = left;
    else if (m.water_m3 > 0 && !(m.base_m3 > 0)) m.water_m3 = left;
    else { toast('Type the oil : water ratio (for example 80 : 20), or type only the water or only the base fluid.', true); return; }
    cb.changed(true);
  }; });
  $$('[data-mxprod]', body).forEach((b) => { b.onclick = () => {
    const m = mixes[Number(b.dataset.mxprod)];
    iv.tx.push({ tx_type: 'consumption', sub_type: 'Fresh mix', product_id: null, qty: null, section_id: null, reference: null, remarks: null, mix_id: m.id, system: m.system, dist: [] });
    const n = iv.tx.length - 1;
    Promise.resolve(cb.changed(true)).then(() => { const el = document.querySelector(`[data-mpp="${n}"]`); if (el) el.focus(); });
  }; });
  // Products of the mix, edited in place: they are the 13.0 consumption lines of the mix.
  $$('[data-mpp]', body).forEach((el) => el.addEventListener('change', () => { iv.tx[Number(el.dataset.mpp)].product_id = el.value ? Number(el.value) : null; cb.changed(true); }));
  $$('[data-mpt]', body).forEach((el) => el.addEventListener('change', () => { iv.tx[Number(el.dataset.mpt)].sub_type = el.value; cb.changed(false); }));
  $$('[data-mpq]', body).forEach((el) => el.addEventListener('input', () => { iv.tx[Number(el.dataset.mpq)].qty = el.value === '' ? null : Number(el.value); cb.changed(false); }));
  $$('[data-mprm]', body).forEach((b) => { b.onclick = () => { if (!askDelete('this product from the mix (its line in Daily product usage goes too)')) return; iv.tx.splice(Number(b.dataset.mprm), 1); cb.changed(true); }; });
  // What is still to put somewhere: the volume mixed less what is in the rows.
  const leftOf = (m) => { const r = ((cb.getCheck().mixes) || []).find((x) => x.id === m.id); const put = (m.transfers || []).reduce((a, t) => a + (Number(t.volume_m3) || 0), 0); return r ? r.mixed_m3 - put : 0; };
  $$('[data-mxtadd]', body).forEach((b) => { b.onclick = () => {
    const m = mixes[Number(b.dataset.mxtadd)]; const left = leftOf(m);
    const used = new Set((m.transfers || []).map((t) => Number(t.to)));
    const next = tanks.find((x) => x.system === m.system && !used.has(x.id) && x.status !== 'Out of service');
    (m.transfers || (m.transfers = [])).push({ to: next ? next.id : null, volume_m3: left > 1e-9 ? left : null, mud_type: m.mud_type || (next && next.fluid_type) || null, mw_kgm3: m.mw_kgm3 ?? null });
    cb.changed(true);
  }; });
  // The hole: a calculated hole takes today's hole fill (1.0 to 5.0), from the pit chosen (the 14.0 fill pit).
  const toHole = (m, t) => {
    const fi = fiNow();
    t.to = 'hole'; t.auto = !!fi.auto; t.via = t.via || mixVia(m, tanks, fi);
    if (t.auto) { t.volume_m3 = mixHoleVol(fi.hole_fill_m3, mixFillSpare(mixes, tanks, fi)); 
      // Taken from the whole Active system, unless the Reserve system is chosen under Hole volume.
      t.via = 'active'; if (fi.fill_loc !== 'sys:reserve' && cb.setFill) cb.setFill('sys:active'); }
  };
  $$('[data-mxhole]', body).forEach((b) => { b.onclick = () => {
    const m = mixes[Number(b.dataset.mxhole)];
    if ((m.transfers || []).some((t) => t.to === 'hole')) { toast('The hole is already in the list.', true); return; }
    const left = leftOf(m);
    const t = { to: 'hole', volume_m3: left > 1e-9 ? left : null, mud_type: m.mud_type || null, mw_kgm3: m.mw_kgm3 ?? null };
    toHole(m, t);
    (m.transfers || (m.transfers = [])).push(t);
    cb.changed(true);
  }; });
  $$('[data-mxtrm]', body).forEach((b) => { b.onclick = () => { const [k, j] = ix(b.dataset.mxtrm); mixes[k].transfers.splice(j, 1); cb.changed(true); }; });
  $$('[data-mxtk]', body).forEach((el) => el.addEventListener('change', () => {
    const [k, j] = ix(el.dataset.mxtk); const m = mixes[k]; const t = m.transfers[j];
    if (el.value === 'hole') toHole(m, t);
    else { t.to = el.value ? Number(el.value) : null; delete t.auto; delete t.via; const x = tanks.find((y) => y.id === t.to); if (x && !t.mud_type) t.mud_type = m.mud_type || x.fluid_type || null; }
    cb.changed(true);
  }));
  $$('[data-mxvia]', body).forEach((el) => el.addEventListener('change', () => {
    const [k, j] = ix(el.dataset.mxvia); const t = mixes[k].transfers[j];
    if (t.auto && fiNow().auto) { t.via = el.value.startsWith('sys:') ? 'active' : Number(el.value); if (cb.setFill) cb.setFill(el.value); } else t.via = el.value === 'active' || !el.value ? 'active' : Number(el.value);
    cb.changed(true);
  }));
  $$('[data-mxts]', body).forEach((el) => el.addEventListener('change', () => {
    const [k, j] = ix(el.dataset.mxts); const t = mixes[k].transfers[j];
    const x = tanks.find((y) => y.id === Number(t.to));
    if (x && cb.setRole) cb.setRole(x.key, el.value);
  }));
  $$('[data-mxbal]', body).forEach((b) => { b.onclick = async () => {
    const k = Number(b.dataset.mxbal);
    b.disabled = true;
    try { if (cb.recheck) await cb.recheck(); } finally { b.disabled = false; }
    iv.balOpen = iv.mixes[k] ? iv.mixes[k].id : null;
    mixRefresh(body, iv, cb.getCheck());
    const box = $(`[data-mxbalbox="${k}"]`, body); if (box) box.scrollIntoView({ block: 'nearest' });
  }; });
  $$('[data-mxtv]', body).forEach((el) => {
    el.addEventListener('input', () => { const [k, j] = ix(el.dataset.mxtv); mixes[k].transfers[j].volume_m3 = el.value === '' ? null : cv(el.value, 'volume'); cb.changed(false); });
    // The tank would close over its capacity: a pop-up when the volume is entered. Its closing volume (14.0, all lines of
    // the day) as it was when the box was opened, with the change typed.
    const tankOfRow = (t) => (t.to && t.to !== 'hole' ? (iv.flTanks || tanks).find((y) => y.id === Number(t.to)) : null);
    let was = null;
    el.addEventListener('focus', () => { const [k, j] = ix(el.dataset.mxtv); const t = mixes[k].transfers[j]; const x = tankOfRow(t); was = x ? { to: t.to, v: Number(t.volume_m3) || 0, closing: Number(x.closing_m3) || 0 } : null; });
    el.addEventListener('change', () => {
      const [k, j] = ix(el.dataset.mxtv); const t = mixes[k].transfers[j];
      const x = tankOfRow(t);
      if (!x || !(x.capacity_m3 > 0) || !(Number(t.volume_m3) > 0)) return;
      if (!was || was.to !== t.to) return;
      const end = was.closing + Number(t.volume_m3) - was.v;
      was = { to: t.to, v: Number(t.volume_m3), closing: end };
      const V = (v) => `${dv(v, 'volume', 2) || '0'} ${ul('volume')}`;
      if (end <= x.capacity_m3 + 1e-6 || V(end) === V(x.capacity_m3)) return;
      openModal({ title: 'Volume more than the tank capacity', size: 'small',
        body: `<p><b>${esc(x.name)}</b>${x.code ? ` (${esc(x.code)})` : ''} holds <b>${esc(V(x.capacity_m3))}</b>.</p><p>It would close the day at <b class="bad">${esc(V(end))}</b>, which is <b class="bad">${esc(V(end - x.capacity_m3))}</b> more than the tank capacity.</p><p class="muted small">Put less into this tank, or share the rest into another tank.</p>`,
        buttons: [{ label: 'OK', cls: 'primary' }] });
    });
  });
}
// Volume balance of a mix: the volume mixed worked out again, against the volume to mix and against what is put into
// the tanks and the hole; every row complete; the tanks within 0 and their capacity; the 14.0 balance of the report.
function mixChecks(m, r, fi, tanks) {
  const V = (x) => `${dv(x, 'volume', 2) || '0'} ${ul('volume')}`;
  const checks = [];
  const add = (label, ok, detail) => checks.push({ label, ok, detail });
  const sum = r.weight_m3 + r.product_m3 + r.water_m3 + r.base_m3;
  const treat = !(r.target_m3 > 0);
  add('Volume mixed = weighting material + products + water + base fluid', Math.abs(sum - r.mixed_m3) <= 1e-6 && !r.unknown && (treat || r.mixed_m3 > 0),
    `${V(r.weight_m3)} + ${V(r.product_m3)} + ${V(r.water_m3)} + ${V(r.base_m3)} = ${V(sum)}${r.unknown ? `; ${r.unknown} product${r.unknown > 1 ? 's' : ''} not counted (no pack size or density)` : ''}`);
  if (!treat) add('Volume mixed = volume to mix (within 0.5 %)', mixTgtOk(r),
    r.target_m3 === null || !(r.target_m3 > 0) ? 'enter the volume to mix' : `mixed ${V(r.mixed_m3)}, to mix ${V(r.target_m3)}, difference ${r.diff_m3 < 0 ? '−' : r.diff_m3 > 0 ? '+' : ''}${V(Math.abs(r.diff_m3))}`);
  if (m.tank) {
    add('Volume mixed = transferred + left in the mix tank (mix saved with a mix tank)', r.left_m3 >= -1e-3, `${V(r.transferred_m3)} + ${V(Math.max(0, r.left_m3))}`);
  } else if (!treat) {
    add('Volume mixed = put into tanks + put into the hole', Math.abs(r.left_m3) <= 1e-3 && r.mixed_m3 > 0,
      `${V(r.to_tanks_m3 || 0)} + ${V(r.to_hole_m3 || 0)} = ${V((r.to_tanks_m3 || 0) + (r.to_hole_m3 || 0))} of ${V(r.mixed_m3)}${r.left_m3 > 1e-3 ? `; ${V(r.left_m3)} still to put into a tank or the hole` : r.left_m3 < -1e-3 ? `; ${V(-r.left_m3)} more than mixed` : ''}`);
  }
  const rows = m.transfers || [];
  const open = rows.map((t, j) => (!t.to ? `row ${j + 1}: no tank` : t.to === 'hole' && !t.via && !m.tank ? `row ${j + 1}: no pit for the hole` : !(Number(t.volume_m3) > 0) && !(t.to === 'hole' && t.auto) ? `row ${j + 1}: no volume` : null)).filter(Boolean);
  if (!treat || rows.length) add('Every row has its tank (or the pit of the hole) and its volume', !open.length && rows.length > 0, open.join(', ') || (rows.length ? `${rows.length} row${rows.length > 1 ? 's' : ''}` : 'no row yet'));
  const fp = mixFillPit(tanks, fi);
  const keys = [m.tank, ...rows.map((t) => (t.to === 'hole' ? (t.via === 'active' ? fp && fp.id : t.via) : t.to))].filter(Boolean).map(Number);
  const touched = tanks.filter((x) => keys.includes(x.id));
  const N = (x) => Number(String(dv(x, 'volume', 2) || '0').replace(/,/g, ''));
  const neg = touched.filter((x) => N(x.closing_m3) < 0); const over = touched.filter((x) => x.capacity_m3 > 0 && N(x.closing_m3) > N(x.capacity_m3));
  add('Tanks: not below empty, not over capacity (closing volume)', !neg.length && !over.length,
    [...neg.map((x) => `${x.name} below empty (${V(x.closing_m3)})`), ...over.map((x) => `${x.name} over capacity (${V(x.closing_m3)} of ${V(x.capacity_m3)})`)].join(', ') || touched.map((x) => `${x.name} ${V(x.closing_m3)}`).join(', ') || 'no tank');
  const ah = rows.find((t) => t.to === 'hole' && t.auto);
  if (ah) {
    const sysN = fi.fill_loc === 'sys:active' ? 'the Active system' : fi.fill_loc === 'sys:reserve' ? 'the Reserve system' : (mixFillPit(tanks, fi) || {}).name;
    add('Mud for the hole is taken from the mix and the tanks', !!sysN, sysN ? `the well takes ${V(fi.hole_fill_m3 || 0)}: ${V(Math.min(r.to_hole_m3 || 0, Math.max(0, fi.hole_fill_m3 || 0)))} of this mix, the rest from ${sysN}` : 'choose where it comes from');
  }
  if (fi.balance) {
    const bad = fi.balance.checks.filter((x) => !x.ok);
    add('Volume balance of the report', fi.balance.ok, fi.balance.ok ? `all ${fi.balance.checks.length} checks pass` : bad.map((x) => `${x.label}: ${balText(x.detail)}`).join('; '));
  }
  return checks;
}
function mixBalancePanel(m, checks) {
  const n = checks.filter((x) => !x.ok).length;
  const li = (x) => `<li class="${x.ok ? 'ok' : 'bad'}"><span class="bal-mk">${x.ok ? '✓' : '✗'}</span><span><b>${esc(x.label)}</b><br><span class="muted small">${esc(x.detail)}</span></span></li>`;
  return `<div class="bal-panel ${n ? 'bad' : 'ok'}" style="margin-top:8px"><div class="bal-head"><span class="bal-ic">${n ? '⚠' : '✓'}</span><div style="flex:1"><b>${n ? `${n} thing${n === 1 ? '' : 's'} to correct` : 'Volume balanced'}</b>
    <div class="small">${n ? 'Correct what is marked below, then check again.' : `Every volume of ${esc(m.name)} adds up.`}</div></div><button class="btn sm" type="button" data-mxbalx="1" title="Close this panel">Close ×</button></div>
    ${n ? `<ul class="bal-list">${checks.filter((x) => !x.ok).map(li).join('')}</ul>` : ''}
    <details class="bal-all"><summary>All ${checks.length} checks (${checks.length - n} pass)</summary><ul class="bal-list">${checks.map(li).join('')}</ul></details></div>`;
}
// Volume mixed against the volume to mix, as the 13.0 check: the volume to mix is a target, so a difference within
// 0.5 % of it (at least 1 litre), or one that shows as 0 in the decimals of the well, is the volume to mix.
const mixTgtOk = (r) => r.target_m3 !== null && r.target_m3 !== undefined && r.target_m3 > 0 && r.diff_m3 !== null
  && (Math.abs(r.diff_m3) <= Math.max(1e-3, 0.005 * Math.abs(r.target_m3)) || Number(String(dv(Math.abs(r.diff_m3), 'volume', 2) || '0').replace(/,/g, '')) === 0);
// The balance bar of a mix, always shown: volume mixed = put into tanks + hole (the balance), and against the volume to
// mix (a note: the volume to mix is a target).
function mixBar(m, r) {
  const V = (x) => `${dvx(x)} ${ul('volume')}`;
  if (!(r.target_m3 > 0)) {
    const liq = (r.water_m3 || 0) + (r.base_m3 || 0);
    const short = !m.tank && liq > 1e-3 && r.left_m3 > 1e-3;
    const parts = [`${V(r.mixed_m3 || 0)} added: products${liq > 1e-3 ? ', water and base fluid' : ''}`];
    if ((r.to_tanks_m3 || 0) > 1e-6) parts.push(`${V(r.to_tanks_m3)} into tanks`);
    if ((r.to_hole_m3 || 0) > 1e-6) parts.push(`${V(r.to_hole_m3)} into the hole`);
    if ((r.hole_from_tanks_m3 || 0) > 1e-3) parts.push(`${V(r.hole_from_tanks_m3)} more for the hole from the tanks`);
    return `<div class="bal-panel ${short ? 'bad' : 'note'}" style="margin:0 0 8px;padding:6px 10px"><b>${short ? '⚠ Water or base fluid not put in' : 'No volume to mix'}</b> <span class="small">${parts.join(' · ')} — ${short ? `put the other ${V(Math.min(r.left_m3, liq))} into a tank or the hole` : 'the products are booked as consumption; type a volume to mix to keep this mix and check its balance'}</span></div>`;
  }
  if (!(r.mixed_m3 > 0)) return '<div class="bal-panel bad" style="margin:0 0 8px;padding:6px 10px"><b>⚠ Nothing mixed yet</b> <span class="small">add products to this mix, water or base fluid.</span></div>';
  const putOk = m.tank ? r.left_m3 >= -1e-3 : Math.abs(r.left_m3) <= 1e-3;
  const tgtOk = mixTgtOk(r);
  const ok = putOk && !(r.unplaced_m3 > 1e-3);
  const parts = [`<b>${V(r.mixed_m3)}</b> mixed`, `${V(r.to_tanks_m3 || 0)} into tanks`, `${V(r.to_hole_m3 || 0)} into the hole`];
  const why = [];
  if (r.unplaced_m3 > 1e-3) why.push(`${V(r.unplaced_m3)} in rows without a tank (or a hole without its pit): not counted`);
  if (!m.tank && r.left_m3 > 1e-3) why.push(`${V(r.left_m3)} still to put into a tank or the hole`);
  if (r.left_m3 < -1e-3) why.push(`${V(-r.left_m3)} more put in than mixed`);
  const note = tgtOk ? '' : r.target_m3 > 0 ? `volume mixed is ${V(Math.abs(r.diff_m3))} ${r.diff_m3 < 0 ? 'short of' : 'over'} the volume to mix (${V(r.target_m3)})` : 'enter the volume to mix';
  return `<div class="bal-panel ${ok ? 'ok' : 'bad'}" style="margin:0 0 8px;padding:6px 10px"><b>${ok ? '✓ Volume balanced' : '⚠ Not balanced'}</b> <span class="small">${parts.join(' · ')}${m.tank ? ` · ${V(Math.max(0, r.left_m3))} left in the mix tank` : ''}${why.length ? ` — ${esc(why.join('; '))}` : ''}</span>${note ? `<div class="small mix-tgt-note">⚠ ${esc(note)}</div>` : ''}</div>`;
}
// Calculated figures of the mixes, from the checks.
function mixRefresh(body, iv, c) {
  if (!$('#mixBox', body)) return;
  // The 14.0 figures (tanks, hole, balance) are read again on every refresh: they change after each check.
  if (iv.cbRef) { if (iv.cbRef.fluid) iv.flInfo = iv.cbRef.fluid(); if (iv.cbRef.tanks) iv.flTanks = iv.cbRef.tanks(); }
  const fi = iv.flInfo || {};
  const v3 = (m3) => (m3 === null || m3 === undefined ? '–' : `${dv(m3, 'volume', 2) || '0'} ${ul('volume')}`);
  const fq = (v) => (+Number(v).toFixed(3)).toLocaleString('en-US', { maximumFractionDigits: 3 });
  (iv.mixes || []).forEach((m, k) => {
    const r = (c.mixes || []).find((x) => x.id === m.id);
    if (!r) return;
    for (const key of ['weight_m3', 'product_m3', 'mixed_m3', 'target_m3', 'diff_m3']) {
      const td = $(`[data-mxv="${k}:${key}"]`, body); if (!td) continue;
      const v = r[key];
      td.innerHTML = key === 'mixed_m3' ? `<b>${esc(v3(v))}</b>` : key === 'diff_m3' && v !== null ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${esc(v3(Math.abs(v)))}` : esc(v3(v));
      if (key === 'diff_m3') td.classList.toggle('warn', v !== null && !mixTgtOk(r));
    }
    const ow = $(`[data-mxowr="${k}"]`, body);
    if (ow) ow.textContent = r.owr ? `Liquids put in: base fluid ${r.owr.oil_pct.toFixed(1)} % : water ${r.owr.water_pct.toFixed(1)} %` : '';
    const p = $(`[data-mxp="${k}"]`, body);
    // Products edited in place: their volume (13.0 check) and the stock left.
    iv.tx.forEach((t, i) => {
      if (t.mix_id !== m.id || t.tx_type !== 'consumption') return;
      const rv = (c.rows || [])[i] || {};
      const vtd = $(`[data-mpv="${i}"]`, body);
      if (vtd) { vtd.textContent = rv.volume_m3 === null || rv.volume_m3 === undefined ? (rv.reason ? 'not counted' : '') : dv(rv.volume_m3, 'volume', 3); vtd.title = rv.reason || ''; vtd.classList.toggle('warn', !!rv.reason); }
      const st0 = (c.stock || []).find((q) => q.product_id === Number(t.product_id));
      const std = $(`[data-mps="${i}"]`, body);
      if (std) { std.textContent = st0 ? `${fq(st0.closing)} ${st0.unit || ''}` : ''; std.classList.toggle('bad', !!st0 && st0.closing < -1e-9); std.title = st0 && st0.closing < -1e-9 ? 'More used than in stock: enter it in Daily product received first' : 'Closing stock of the product on this report'; }
    });
    if (p) p.innerHTML = r.lines.length ? `<table class="data compact"><thead><tr><th>Product</th><th class="num">Quantity</th><th class="num">${uh('Volume', 'volume')}</th></tr></thead><tbody>${r.lines.map((l) => `<tr><td>${esc(l.name)}${l.weighting ? ' <span class="tag">weighting</span>' : ''}</td><td class="num">${esc(fq(l.qty))} ${esc(l.unit || '')}</td><td class="num ${l.volume_m3 === null ? 'warn' : ''}" title="${esc(l.reason || '')}">${l.volume_m3 === null ? 'not counted' : esc(dv(l.volume_m3, 'volume', 3))}</td></tr>`).join('')}</tbody></table>`
      : '<div class="muted small">No products yet. In Consumption, choose Active or Reserve under "Added to", or use the button below.</div>';
    // The hole fill of a calculated hole follows 1.0 to 5.0 (14.0): kept up to date on its row.
    (m.transfers || []).forEach((t, j) => {
      if (t.to !== 'hole' || !t.auto || fi.hole_fill_m3 === null || fi.hole_fill_m3 === undefined) return;
      const v = mixHoleVol(fi.hole_fill_m3, mixFillSpare(iv.mixes, iv.flTanks || [], fi));
      if (Math.abs((Number(t.volume_m3) || 0) - v) > 1e-9) { t.volume_m3 = v; const inp = $(`[data-mxtv="${k}:${j}"]`, body); if (inp) inp.value = String(+Number(dn(v, 'volume')).toFixed(4)); if (iv.cbRef && iv.cbRef.changed) setTimeout(() => iv.cbRef.changed(false), 0); }
    });
    const bar = $(`[data-mxbar="${k}"]`, body); if (bar) bar.innerHTML = mixBar(m, r);
    const bx = $(`[data-mxbalbox="${k}"]`, body);
    if (bx) {
      bx.innerHTML = iv.balOpen === m.id ? mixBalancePanel(m, mixChecks(m, r, fi, iv.flTanks || [])) : '';
      const bxClose = $('[data-mxbalx]', bx); if (bxClose) bxClose.onclick = () => { iv.balOpen = null; bx.innerHTML = ''; };
    }
    const s = $(`[data-mxtsum="${k}"]`, body);
    if (s) s.innerHTML = r.treatment && !m.tank
      ? `<span class="fl-dist-sum">${(r.hole_row_m3 || 0) > 1e-6 ? `Into the hole ${esc(v3(r.hole_row_m3))}: ${esc(v3(r.to_hole_m3))} of this mix, ${esc(v3(r.hole_from_tanks_m3 || 0))} from the tanks${(r.to_tanks_m3 || 0) > 1e-6 ? ` · into tanks ${esc(v3(r.to_tanks_m3))}` : ''}` : `Put in ${esc(v3(r.transferred_m3))} · no volume to mix`}</span>`
      : m.tank
      ? `<span class="fl-dist-sum ${r.transferred_m3 > r.mixed_m3 + 1e-3 ? 'warn' : 'ok'}">Transferred ${esc(v3(r.transferred_m3))} of ${esc(v3(r.mixed_m3))} mixed · left in the mix tank ${esc(v3(Math.max(0, r.left_m3)))}</span>`
      : `<span class="fl-dist-sum ${Math.abs(r.left_m3) <= 1e-3 && !(r.unplaced_m3 > 1e-3) ? 'ok' : 'warn'}">Put in ${esc(v3(r.transferred_m3))} of ${esc(v3(r.mixed_m3))} mixed${r.left_m3 > 1e-3 ? ` · ${esc(v3(r.left_m3))} still to put in` : r.left_m3 < -1e-3 ? ` · ${esc(v3(-r.left_m3))} more than mixed` : ' · all put in'}${(r.hole_from_tanks_m3 || 0) > 1e-3 ? ` · the hole takes ${esc(v3(r.hole_from_tanks_m3))} more from the tanks` : ''}${r.unplaced_m3 > 1e-3 ? ` · ${esc(v3(r.unplaced_m3))} in rows without a tank` : ''}</span>`;
    // The hole of this mix: the calculated hole volume and what is filled today, or why it is not calculated.
    const hn = $(`[data-mxhnote="${k}"]`, body);
    if (hn) {
      const ht = (m.transfers || []).find((t) => t.to === 'hole');
      const src = fi.fill_loc === 'sys:active' ? 'the tanks of the Active system' : fi.fill_loc === 'sys:reserve' ? 'the tanks of the Reserve system' : (mixFillPit(iv.flTanks || [], fi) || {}).name || 'no tank: choose one';
      const takes = fi.hole_fill_m3 > 0 ? fi.hole_fill_m3 : 0;
      hn.innerHTML = !ht ? '' : fi.auto
        ? `<div class="hint small" style="margin:6px 0">${takes > 1e-6 ? `The well takes <b>${esc(v3(takes))}</b> today${fi.hole_from_mix ? ' (first report: it starts empty)' : ''}. This mix gives ${esc(v3(Math.min(r.to_hole_m3 || 0, takes)))}${takes - (r.to_hole_m3 || 0) > 1e-3 ? `, the other ${esc(v3(takes - (r.to_hole_m3 || 0)))} comes from ${esc(src)}` : ''}. The program takes it out of the tanks for you.` : 'The well is full: it takes no mud today.'}</div>`
        : `<div class="notice small" style="margin:6px 0">Hole volume not calculated: ${esc(fi.hole_reason || 'no well geometry')}. Complete it to have the hole volume worked out, or type the volume put into the hole.</div>`;
    }
  });
}
// The cards of the mixes at the top of 13.0: the volume mixed and where it went, the hole volume (14.0) with what the
// mixes put into it, and whether every mix balances.
function mixKpis(iv, c) {
  const mx = (c.mixes || []).filter((r) => (iv.mixes || []).some((m) => m.id === r.id));
  const fi = iv.cbRef && iv.cbRef.fluid ? iv.cbRef.fluid() : (iv.flInfo || {});
  const V = (x, d = 1) => `${esc(dv(x || 0, 'volume', d) || '0')}`;
  const u = `<small>${esc(ul('volume'))}</small>`;
  const sum = (k) => mx.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const mixed = sum('mixed_m3'); const tanks = sum('to_tanks_m3'); const hole = sum('to_hole_m3');
  const legacy = (iv.mixes || []).some((m) => m.tank);
  const bad = mx.filter((r) => r.mixed_m3 > 1e-3 && !(r.balanced || (legacy && r.left_m3 >= -1e-3))).length;
  // Without a volume to mix, more or less put in than mixed is not flagged.
  const kept = mx.filter((r) => !r.treatment);
  const left = kept.reduce((a, r) => a + (Number(r.left_m3) || 0), 0);
  const mixCard = mx.length ? `<div class="kpi ${bad ? 'kpi-bad' : 'kpi-ok'}"><div class="k">Volume mixed</div><div class="v ${bad ? 'bad' : ''}">${V(mixed)} ${u}</div><div class="s">into tanks ${V(tanks)} · into the hole ${V(hole)}${Math.abs(left) > 1e-3 ? ` · <b class="bad">${left > 0 ? `${V(left, 2)} not put in` : `${V(-left, 2)} over`}</b>` : ''}<br><b class="${bad ? 'bad' : 'ok'}">${bad ? `⚠ ${bad} mix${bad > 1 ? 'es' : ''} not balanced` : mixed > 1e-3 ? '✓ volume balanced' : 'nothing mixed yet'}</b></div></div>` : '';
  const hv = fi.hole_m3;
  const holeCard = `<div class="kpi"><div class="k">Hole volume</div><div class="v">${hv === null || hv === undefined ? '–' : `${V(hv)} ${u}`}</div><div class="s">${fi.hole_open_m3 !== null && fi.hole_open_m3 !== undefined ? `opening ${V(fi.hole_open_m3)} · ` : ''}${fi.auto ? `calculated (1.0 to 5.0) · filled today ${V(fi.hole_fill_m3)}${fi.hole_from_mix ? ' (filled from the mix)' : ''}` : `<b class="bad">not calculated: ${esc(fi.hole_reason || 'no well geometry')}</b>`}${hole > 1e-6 ? ` · from mixes ${V(hole)}` : ''}</div></div>`;
  return mixCard + holeCard;
}
// Calculated cells, the figures, the stock table and the volume by pit, without redrawing the inputs.
function inventoryRefresh(body, iv, c) {
  if (!$('#ivKpis', body)) return;
  mixRefresh(body, iv, c);
  const fq = (v) => (v === null || v === undefined ? '' : (+Number(v).toFixed(3)).toLocaleString('en-US', { maximumFractionDigits: 3 }));
  const money = (v) => (v === null || v === undefined ? '–' : fmtCost(v));
  const t = c.totals;
  c.rows.forEach((r, i) => {
    const v = $(`[data-iv="${i}"]`, body); if (v) { v.textContent = r.volume_m3 === null ? (r.reason ? '–' : '') : dv(r.volume_m3, 'volume', 2); v.title = r.reason || ''; v.classList.toggle('warn', !!r.reason); }
    const k = $(`[data-ic="${i}"]`, body); if (k) k.textContent = r.cost === null ? '' : money(r.cost);
  });
  const ks = $('#ivKpiSum', body); if (ks) ks.textContent = `cost today ${money(t.daily_cost)} · volume added ${dv(t.volume_m3, 'volume', 1) || '0'} ${ul('volume')}`;
  $('#ivKpis', body).innerHTML = `
    <div class="kpi"><div class="k">Product cost today</div><div class="v">${esc(money(t.daily_cost))}</div><div class="s">cumulative ${esc(money(iv.cost_before + t.daily_cost))}</div></div>
    <div class="kpi"><div class="k">Volume added by products</div><div class="v">${esc(dv(t.volume_m3, 'volume', 1) || '0')} <small>${esc(ul('volume'))}</small></div><div class="s">fresh mix ${esc(dv(t.volume_fresh_m3, 'volume', 1) || '0')} · treatment ${esc(dv(t.volume_treatment_m3, 'volume', 1) || '0')}${t.volume_unknown ? ` · ${t.volume_unknown} line${t.volume_unknown > 1 ? 's' : ''} not counted` : ''}</div></div>
    <div class="kpi"><div class="k">Weight added</div><div class="v">${esc(dv(t.mass_kg, 'mass', 0) || '0')} <small>${esc(ul('mass'))}</small></div><div class="s">products consumed</div></div>
    <div class="kpi"><div class="k">Below minimum stock</div><div class="v ${t.below_min ? 'bad' : ''}">${t.below_min}</div><div class="s">stock value ${esc(money(t.stock_value))}</div></div>${mixKpis(iv, c)}`;
  $('#ivStock', body).innerHTML = c.stock.length ? `<table class="data compact inv-stock"><thead><tr><th>Product</th><th>Unit</th><th class="num">Opening</th><th class="num">Received</th><th class="num">Consumed</th><th class="num">Sent out</th><th class="num">Adjusted</th><th class="num">Closing</th><th class="num">Min.</th><th class="num">Price</th><th class="num">Cost today</th></tr></thead>
    <tbody>${c.stock.map((x) => `<tr class="${x.closing < -1e-9 ? 'neg' : x.below_min ? 'low' : ''}"><td><b>${esc(x.name)}</b> <span class="muted small">${esc(x.code)}</span></td><td>${esc(x.unit || '')}</td>
      <td class="num">${fq(x.opening)}</td><td class="num in">${x.receipt ? `+${fq(x.receipt)}` : ''}</td><td class="num out">${x.consumption ? `−${fq(x.consumption)}` : ''}</td><td class="num out">${x.transfer_out ? `−${fq(x.transfer_out)}` : ''}</td>
      <td class="num">${x.adj_plus || x.adj_minus ? `${x.adj_plus - x.adj_minus >= 0 ? '+' : '−'}${fq(Math.abs(x.adj_plus - x.adj_minus))}` : ''}</td><td class="num close"><b>${fq(x.closing)}</b></td>
      <td class="num">${x.min_stock === null || x.min_stock === undefined ? '' : fq(x.min_stock)}</td><td class="num">${esc(money(x.price))}</td><td class="num">${x.cost ? esc(money(x.cost)) : ''}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="10"><b>Total</b></td><td class="num"><b>${esc(money(t.daily_cost))}</b></td></tr></tfoot></table>` : '<div class="empty">No stock on location and no transactions yet.</div>';
  $('#ivPits', body).innerHTML = c.pits.length ? `<table class="data compact"><thead><tr><th>Used for</th><th>Pit</th><th class="num">Lines</th><th class="num">${uh('Weight added', 'mass')}</th><th class="num">${uh('Volume added', 'volume')}</th><th class="num">Cost</th></tr></thead>
    <tbody>${c.pits.map((g) => `<tr><td>${esc(g.use || '–')}</td><td>${esc(g.pit)}</td><td class="num">${g.products}</td><td class="num">${esc(dv(g.mass_kg, 'mass', 0))}</td><td class="num"><b>${esc(dv(g.volume_m3, 'volume', 2))}</b>${g.unknown ? ` <span class="tag" title="Lines whose volume could not be worked out (pack size or SG missing)">+${g.unknown} not counted</span>` : ''}</td><td class="num">${esc(money(g.cost))}</td></tr>`).join('')}</tbody></table>`
    : '<div class="empty">No consumption on this report.</div>';
}

// 14.0 Fluid inventory, laid out like the Vol Summary sheet of the DMR workbook. For each pit and the hole: opening →
// volume mixed (base fluid, water, products and weighting material from 13.0) + whole mud received (from the well's
// fluid master) ± transfers − losses − sent out ± adjustments → closing. The hole volume is calculated from the well
// geometry (sections 1.0 to 5.0); its change and the hole losses are taken from the pit that fills the hole. Fluid
// stock per fluid of the master: opening + received − used − backload − lost. The volumes, stock and cost are worked
// out on the server (src/stage2/reportfluids.js, src/services/holevolume.js); every volume in the well's units.
const FL_SUBS = [['receipt', 'Mud received', '+ Add mud received'], ['transfer_out', 'Mud returned', '+ Add mud returned'], ['transfer', 'Tank transfers', '+ Add transfer line'], ['empty', 'Empty ACTIVE / RESERVE', null], ['conv', 'Mud conversion', null], ['mix', 'Mixing', null], ['loss', 'Losses', '+ Add loss'], ['adjustment', 'Mud volume adjustments', '+ Add adjustment'], ['history', 'Transaction history', null]];
const flSwatch = (l) => `<span class="fl-sw" style="background:${esc(l.kind === 'hole' ? 'var(--ink)' : (l.color || 'var(--line)'))}"></span>`;
// Transaction history of one tank: Active or Reserve inventory, then a tank of it (pits of the Well configuration).
function fluidLedger(body, fl, locs) {
  const catEl = $('#flLgCat', body); const tankEl = $('#flLgTank', body); const out = $('#flLedger', body);
  if (!catEl) return;
  const pits = locs.filter((l) => l.kind === 'pit');
  fl.ledger = fl.ledger || { cat: pits.some((l) => l.system !== 'reserve') ? 'active' : 'reserve', tank: null };
  catEl.value = fl.ledger.cat;
  const fill = () => {
    const list = pits.filter((l) => (fl.ledger.cat === 'reserve' ? l.system === 'reserve' : l.system !== 'reserve'));
    if (!list.some((l) => l.key === fl.ledger.tank)) fl.ledger.tank = list.length ? list[0].key : null;
    tankEl.innerHTML = list.length ? list.map((l) => `<option value="${esc(l.key)}" ${l.key === fl.ledger.tank ? 'selected' : ''}>${esc(l.name)} · ${esc(l.code)} (${esc(l.pit_type || '')})</option>`).join('') : '<option value="">No tanks of this inventory</option>';
  };
  const load = async () => {
    if (!fl.ledger.tank) { out.innerHTML = '<div class="empty">No tanks of this inventory in the Well configuration.</div>'; return; }
    try {
      const d = await call('fluidTankLedger', fl.well_id, Number(fl.ledger.tank));
      const v = (x) => (x === null || x === undefined ? '' : dv(x, 'volume', 2));
      out.innerHTML = `<table class="data compact inv-stock" id="flLedgerT"><thead><tr><th>Date</th><th>Report</th><th>Transaction</th><th>Details</th><th>Reference</th><th class="num">${uh('In', 'volume')}</th><th class="num">${uh('Out', 'volume')}</th><th class="num">${uh('Balance', 'volume')}</th></tr></thead>
        <tbody>${d.rows.map((r) => `<tr><td>${esc(r.date || '')}</td><td>${r.report_no ? `#${esc(r.report_no)}` : ''}</td><td>${esc(r.kind)}</td><td>${esc(r.description || '')}</td><td>${esc(r.reference || '')}</td><td class="num in">${esc(v(r.in_m3))}</td><td class="num out">${esc(v(r.out_m3))}</td><td class="num"><b>${esc(v(r.balance_m3))}</b></td></tr>`).join('')}</tbody></table>`;
    } catch (err) { out.innerHTML = `<div class="notice">${esc(err.message)}</div>`; }
  };
  fill(); load();
  catEl.onchange = () => { fl.ledger.cat = catEl.value; fill(); load(); };
  tankEl.onchange = () => { fl.ledger.tank = tankEl.value; load(); };
}
const cpTx = (t) => ({ ...t, ...(Array.isArray(t.dist) ? { dist: t.dist.map((d) => ({ ...d })) } : {}), ...(Array.isArray(t.conc) ? { conc: t.conc.map((c) => ({ ...c })) } : {}) });
// Concentration of a product in whole mud: kept in kg/m3, shown in kg/m3 or lb/bbl.
const FL_CONC_UNITS = { 'kg/m3': ['kg/m³', 1], 'lb/bbl': ['lb/bbl', 2.853010174] };
// The big button that opens the Active inventory (13.0 and 14.0).
const invButton = () => '<button class="btn inv-big" data-goinv type="button" title="Products and fluids on location: Active system and Reserve pits"><span class="inv-ic" aria-hidden="true">▤</span><span class="inv-tx"><b>View active inventory</b><small>Active system · Reserve pits · Products</small></span></button>';
const flMoney = (v) => (v === null || v === undefined ? '' : fmtCost(v));
// 14.0 → Mud conversion: a change of mud system on the report (WBM → OBM / SBM, also on the same day), in 7 steps.
// fl.conv: { from, to, fluid_id, time, remarks, empty: [{ loc, volume_m3, action }], fill: [{ loc, volume_m3 }], mud_done }
// loc: 'hole', 'active' (all Active pits), 'reserve' (all Reserve pits) or a tank. The lines it makes are worked out by
// the program (validateReportFluids → check.conv).
function convPanel(el, fl, cb) {
  const ro = !can('edit');
  const O = fl.conv_options || { from: ['WBM', 'OBM', 'SBM'], to: ['OBM', 'SBM', 'WBM'], actions: { dump: 'Dump', storage: 'Return to storage' } };
  const vol = (v) => (v === null || v === undefined ? '' : dv(v, 'volume', 2) || '0');
  const opt = (v, l, cur) => `<option value="${esc(v)}" ${String(cur ?? '') === String(v) ? 'selected' : ''}>${esc(l)}</option>`;
  const step = (n, title, sub, done) => `<div class="cv-step${done ? ' done' : ''}"><span class="cv-n">${done ? '✓' : n}</span><b>Step ${n} – ${esc(title)}</b>${sub ? ` <span class="muted small">${sub}</span>` : ''}</div>`;
  const changed = async () => { await cb.changed(false); draw(); };
  const draw = () => {
    const c = cb.getCheck();
    const v = fl.conv;
    const locs = c.locations || [];
    const pits = locs.filter((l) => l.kind === 'pit');
    const fluids = fl.fluids || [];
    if (!v) {
      el.innerHTML = `${step(1, 'Select mud system conversion', 'change the mud system on this report, also part way through the day')}
        <div class="toolbar cv-box" style="gap:10px;align-items:flex-end">
          <div class="field"><label>From</label><select id="cvFrom" ${ro ? 'disabled' : ''}>${O.from.map((x) => opt(x, x, 'WBM')).join('')}</select></div>
          <div class="field"><label>To</label><select id="cvTo" ${ro ? 'disabled' : ''}>${O.to.map((x) => opt(x, x === 'OBM' ? 'OBM' : x, 'OBM')).join('')}</select></div>
          <div class="field"><label>New fluid (fluid master)</label><select id="cvFluid" ${ro ? 'disabled' : ''}><option value="">–</option>${fluids.filter((f) => !f.removed).map((f) => opt(f.id, f.label, null)).join('')}</select></div>
          <div class="field"><label>Time</label><input id="cvTime" type="time" ${ro ? 'disabled' : ''}></div>
          ${ro ? '' : '<button class="btn primary" id="cvStart" type="button">Start conversion</button>'}
        </div>
        <ul class="hint"><li>The program then shows the opening volumes (step 2), takes the old mud out of the hole and the pits, dumped or returned to storage (steps 3 and 4), brings the new fluid in (step 5), switches 10.0 Mud properties (step 6) and writes the whole conversion into the DMR of the day (step 7).</li></ul>`;
      if ($('#cvStart', el)) $('#cvStart', el).onclick = () => {
        const from = $('#cvFrom', el).value; const to = $('#cvTo', el).value;
        if (from === to) { toast('Choose two different mud systems.', true); return; }
        fl.conv = { from, to, fluid_id: $('#cvFluid', el).value ? Number($('#cvFluid', el).value) : null, time: $('#cvTime', el).value || null, remarks: null, empty: [], fill: [], mud_done: false };
        changed();
      };
      return;
    }
    const S = c.conv || { rows: [], systems: {}, totals: {}, steps: {}, errors: [], warnings: [] };
    const rowOf = (k) => (S.rows || []).find((r) => r.key === k) || {};
    const sysRows = (s) => (S.rows || []).filter((r) => r.system === s);
    const before = (k) => (k === 'active' || k === 'reserve' ? sysRows(k).reduce((a, r) => a + Math.max(0, r.before_m3 || 0), 0) : rowOf(k).before_m3 || 0);
    const emptied = (k) => (k === 'active' || k === 'reserve' ? sysRows(k).reduce((a, r) => a + r.dumped_m3 + r.stored_m3, 0) : (rowOf(k).dumped_m3 || 0) + (rowOf(k).stored_m3 || 0));
    const locOpts = (cur) => `<option value="">Choose…</option>${opt('hole', 'Hole', cur)}${opt('active', 'Active pits (all)', cur)}${opt('reserve', 'Reserve pits (all)', cur)}<optgroup label="One tank">${pits.map((l) => opt(l.key, `${l.name} (${l.system === 'reserve' ? 'Reserve' : 'Active'})`, cur)).join('')}</optgroup>`;
    const sum = (g, k) => vol((S.systems[g] || {})[k] || 0);
    // Step 2: opening and before the conversion, by system then by tank.
    const grpRows = (s, label, cols) => {
      const R = sysRows(s); const g = S.systems[s] || {};
      return `<tr class="cv-sys"><td><b>${esc(label)}</b></td>${cols.map((k) => `<td class="num"><b>${esc(vol(g[k] || 0))}</b></td>`).join('')}</tr>`
        + (s === 'hole' ? '' : R.map((r) => `<tr><td style="padding-left:18px">${esc(r.name)}</td>${cols.map((k) => `<td class="num ${k === 'residual_m3' && r[k] < -1e-3 && r.dumped_m3 + r.stored_m3 > 1e-6 ? 'bad' : ''}">${esc(vol(r[k]))}</td>`).join('')}</tr>`).join(''));
    };
    const table = (cols, heads) => `<div class="checks"><table class="data compact cv-table"><thead><tr><th>Location</th>${heads.map((h) => `<th class="num">${h}</th>`).join('')}</tr></thead><tbody>
      ${grpRows('hole', 'Hole', cols)}${grpRows('active', 'Active pits', cols)}${grpRows('reserve', 'Reserve pits', cols)}</tbody>
      <tfoot><tr><td><b>Total</b></td>${cols.map((k) => `<td class="num"><b>${esc(vol((S.totals || {})[k] || 0))}</b></td>`).join('')}</tr></tfoot></table></div>`;
    const u = esc(ul('volume'));
    const lineRow = (kind, r, i) => `<tr data-cvk="${kind}" data-cvi="${i}">
        <td><select data-cvf="loc" ${ro ? 'disabled' : ''}>${locOpts(r.loc)}</select></td>
        <td><input data-cvf="volume_m3" type="number" step="any" min="0" value="${esc(dn(r.volume_m3, 'volume'))}" ${ro ? 'readonly' : ''} style="width:110px"></td>
        <td>${ro ? '' : kind === 'empty' ? `<button class="btn sm" type="button" data-cvall="${i}" title="The whole volume before the conversion">All</button>` : `<button class="btn sm" type="button" data-cvsame="${i}" title="The volume of ${esc(v.from)} taken out of it">Same as taken out</button>`}
          <span class="muted small">${r.loc ? `${kind === 'empty' ? 'in it' : 'out'}: ${esc(vol(kind === 'empty' ? before(r.loc) : emptied(r.loc)))} ${u}` : ''}</span></td>
        ${kind === 'empty' ? `<td><select data-cvf="action" ${ro ? 'disabled' : ''}>${opt('dump', 'Dump', r.action)}${opt('storage', 'Return to storage', r.action || 'storage')}</select></td>` : ''}
        <td>${ro ? '' : `<button class="btn sm danger" type="button" data-cvrm="${kind}:${i}" title="Remove the line">×</button>`}</td></tr>`;
    const st = S.steps || {};
    const resid = (S.totals || {}).residual_m3 || 0;
    const fluid = fluids.find((f) => f.id === v.fluid_id);
    el.innerHTML = `
      ${step(1, 'Select mud system conversion', '', true)}
      <div class="toolbar cv-box" style="gap:10px;align-items:flex-end">
        <div class="field"><label>From</label><select data-cvh="from" ${ro ? 'disabled' : ''}>${O.from.map((x) => opt(x, x, v.from)).join('')}</select></div>
        <div class="field"><label>To</label><select data-cvh="to" ${ro ? 'disabled' : ''}>${O.to.filter((x) => x !== v.from).map((x) => opt(x, x, v.to)).join('')}</select></div>
        <div class="field"><label>New fluid (fluid master)</label><select data-cvh="fluid_id" ${ro ? 'disabled' : ''}><option value="">–</option>${fluids.filter((f) => !f.removed || f.id === v.fluid_id).map((f) => opt(f.id, f.label, v.fluid_id)).join('')}</select></div>
        <div class="field"><label>Time</label><input data-cvh="time" type="time" value="${esc(v.time || '')}" ${ro ? 'disabled' : ''}></div>
        <span class="spacer"></span>${ro ? '' : '<button class="btn sm danger" id="cvRemove" type="button">Remove the conversion</button>'}
      </div>
      ${step(2, 'Capture opening volume', `${esc(v.from)} in the hole, the Active pits and the Reserve pits: at the start of the day and just before the conversion (after the other lines of the day)`, true)}
      ${table(['opening_m3', 'before_m3'], [uh('Opening', 'volume'), uh('Before conversion', 'volume')])}
      ${step(3, 'Empty existing mud system', `choose the hole, the Active pits, the Reserve pits or one tank, enter the volume, then Dump or Return to storage. The Active or Reserve pits are emptied in proportion to the volume of each tank.`, st[3])}
      <div class="checks"><table class="edit cv-lines"><thead><tr><th>Hole / pits</th><th>${uh('Volume', 'volume')}</th><th></th><th>Dump or return to storage</th><th></th></tr></thead>
        <tbody>${v.empty.map((r, i) => lineRow('empty', r, i)).join('') || `<tr><td colspan="5" class="empty">Nothing taken out yet.</td></tr>`}</tbody></table></div>
      ${ro ? '' : `<div class="toolbar" style="margin-top:6px"><button class="btn sm primary" type="button" id="cvAddE">+ Add hole / pits</button><button class="btn sm" type="button" id="cvAllE" title="One line each for the hole, the Active pits and the Reserve pits, with the whole volume">Empty everything</button></div>`}
      ${step(4, `Verify remaining ${v.from} inventory`, 'residual = before conversion − dumped − returned to storage', st[4] && Math.abs(resid) < 1e-3)}
      ${table(['before_m3', 'dumped_m3', 'stored_m3', 'residual_m3'], [uh('Before', 'volume'), uh('Dumped', 'volume'), uh('Returned to storage', 'volume'), uh(`${esc(v.from)} remaining`, 'volume')])}
      <div class="cv-recon ${S.errors.length ? 'bad' : Math.abs(resid) > 1e-3 ? 'warn' : 'ok'}">${S.errors.length ? `✖ ${S.errors.map(esc).join(' ')}`
        : `${Math.abs(resid) > 1e-3 ? '⚠' : '✓'} ${esc(vol((S.totals || {}).before_m3))} ${u} before = ${esc(vol((S.totals || {}).dumped_m3))} dumped + ${esc(vol((S.totals || {}).stored_m3))} returned to storage + ${esc(vol(resid))} ${esc(v.from)} remaining`}</div>
      ${step(5, `Introduce new ${v.to}`, `allocate the new fluid to the hole, the Active pits and the Reserve pits (received from the mud plant${fluid ? `: ${esc(fluid.label)}, priced from the fluid master` : ''})${c.totals && c.totals.hole_auto ? '. The hole volume is calculated: the fluid for the hole goes through the tank(s) that fill the hole' : ''}.`, st[5])}
      <div class="checks"><table class="edit cv-lines"><thead><tr><th>Hole / pits</th><th>${uh('Volume', 'volume')}</th><th></th><th></th></tr></thead>
        <tbody>${v.fill.map((r, i) => lineRow('fill', r, i)).join('') || `<tr><td colspan="4" class="empty">No ${esc(v.to)} put in yet.</td></tr>`}</tbody></table></div>
      ${ro ? '' : `<div class="toolbar" style="margin-top:6px"><button class="btn sm primary" type="button" id="cvAddF">+ Add hole / pits</button><button class="btn sm" type="button" id="cvSameF" title="One line each for the hole, the Active pits and the Reserve pits, with the volume taken out of them">Replace what was taken out</button></div>`}
      ${Math.abs((S.totals || {}).later_m3 || 0) > 1e-6 || (S.rows || []).some((r) => Math.abs(r.later_m3 || 0) > 1e-6)
    ? table(['residual_m3', 'new_m3', 'later_m3', 'after_m3'], [uh(`${esc(v.from)} remaining`, 'volume'), uh(`New ${esc(v.to)}`, 'volume'), uh('Other lines after it', 'volume'), uh('Closing', 'volume')])
    : table(['residual_m3', 'new_m3', 'after_m3'], [uh(`${esc(v.from)} remaining`, 'volume'), uh(`New ${esc(v.to)}`, 'volume'), uh('Closing', 'volume')])}
      ${step(6, 'Update mud properties', `10.0 Mud properties of this report: <b>${esc(cb.mud ? cb.mud.type() || '–' : '–')}</b>`, st[6])}
      <div class="toolbar cv-box">${st[6] ? `<span>✓ The ${esc(v.to)} property records are active in 10.0 (the ${esc(v.from)} checks of the day are kept as the second fluid).</span>`
        : ro ? '' : `<button class="btn sm primary" type="button" id="cvMud">Activate ${esc(v.to)} mud properties in 10.0</button><span class="muted small">The ${esc(v.from)} checks of the day move to the second fluid of 10.0; enter the ${esc(v.to)} checks as Fluid 1.</span>`}</div>
      ${step(7, 'Generate consolidated DMR', 'the conversion as it will be written at the top of the comments of the DMR (GENERATE DMR), with the pits and the volumes on the inventory page', st[7])}
      <div class="field"><label>Remarks for the DMR</label><input data-cvh="remarks" value="${esc(v.remarks || '')}" ${ro ? 'readonly' : ''} placeholder="for example displaced the hole with OBM at 1,200 m, returns clean"></div>
      <pre class="cv-dmr">${esc(S.dmr_text || 'Nothing taken out or put in yet.')}</pre>`;
    // Events.
    $$('[data-cvh]', el).forEach((x) => { x.onchange = () => {
      const k = x.dataset.cvh; let val = x.value || null;
      if (k === 'fluid_id') val = val ? Number(val) : null;
      v[k] = val;
      if (k === 'from' && v.to === v.from) v.to = O.to.find((t) => t !== v.from);
      changed();
    }; });
    $$('tr[data-cvk]', el).forEach((tr) => {
      const r = v[tr.dataset.cvk][Number(tr.dataset.cvi)];
      $$('[data-cvf]', tr).forEach((x) => { x.onchange = () => { const k = x.dataset.cvf; r[k] = k === 'volume_m3' ? cv(x.value, 'volume') : x.value || null; changed(); }; });
    });
    $$('[data-cvall]', el).forEach((b) => { b.onclick = () => { const r = v.empty[Number(b.dataset.cvall)]; if (!r.loc) { toast('Choose the hole or the pits first.', true); return; } r.volume_m3 = before(r.loc); changed(); }; });
    $$('[data-cvsame]', el).forEach((b) => { b.onclick = () => { const r = v.fill[Number(b.dataset.cvsame)]; if (!r.loc) { toast('Choose the hole or the pits first.', true); return; } r.volume_m3 = emptied(r.loc); changed(); }; });
    $$('[data-cvrm]', el).forEach((b) => { b.onclick = () => { const [k, i] = b.dataset.cvrm.split(':'); v[k].splice(Number(i), 1); changed(); }; });
    const on = (id, fn) => { const b = $(id, el); if (b) b.onclick = fn; };
    on('#cvAddE', () => { v.empty.push({ loc: null, volume_m3: null, action: 'storage' }); draw(); });
    on('#cvAddF', () => { v.fill.push({ loc: null, volume_m3: null }); draw(); });
    on('#cvAllE', () => {
      if (v.empty.length && !window.confirm('Replace the lines of step 3 with the whole hole, Active pits and Reserve pits?')) return;
      v.empty = ['hole', 'active', 'reserve'].map((k) => ({ loc: k, volume_m3: before(k), action: 'storage' })).filter((r) => r.volume_m3 > 1e-6);
      changed();
    });
    on('#cvSameF', () => {
      if (v.fill.length && !window.confirm(`Replace the lines of step 5 with the volumes taken out?`)) return;
      v.fill = ['hole', 'active', 'reserve'].map((k) => ({ loc: k, volume_m3: emptied(k) })).filter((r) => r.volume_m3 > 1e-6);
      changed();
    });
    on('#cvRemove', () => { if (!askDelete(`the mud conversion ${v.from} → ${v.to} and its lines from this report`)) return; fl.conv = null; changed(); });
    on('#cvMud', () => { if (cb.mud && cb.mud.switchTo(v.from, v.to)) { v.mud_done = true; changed(); } });
  };
  draw();
}
function fluidsTab(body, fl, cb) {
  const c = cb.getCheck();
  const ro = !can('edit');
  const T = fl.options.types;
  const locs = c.tanks || c.locations;
  const auto = c.totals.hole_auto;
  const fluids = fl.fluids;
  // Role of a tank on this report (Active system or Reserve): as changed on this report, else as before it.
  const roleOf = (k) => fl.roles[k] || fl.base_roles[k] || ((locs.find((x) => x.key === k) || {}).system === 'reserve' ? 'reserve' : 'active');
  const vol = (v, d = 2) => (v === null || v === undefined ? '' : dv(v, 'volume', d));
  // In a calculated hole only losses are entered; receipts, transfers and adjustments go to the pits.
  const locSel = (i, k, cur, t) => {
    // A loss comes from the Active or the Reserve system (split over its tanks by their volume), or from the hole.
    if (t.tx_type === 'loss' && k === 'from_loc') {
      const holes = locs.filter((l) => l.kind === 'hole');
      const old = cur && !String(cur).startsWith('sys:') && !holes.some((l) => l.key === cur) ? locs.find((l) => l.key === cur) : null;
      const o = (v, label) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(label)}</option>`;
      return `<select data-fk="from_loc" data-fx="${i}" ${ro ? 'disabled' : ''} title="The loss is taken from the tanks of the system in proportion to their volume; correct each tank with its strapped volume (Measured)"><option value="">From…</option>${o('sys:active', 'Active system')}${o('sys:reserve', 'Reserve system')}${holes.map((l) => o(l.key, l.name)).join('')}${old ? `<option value="${esc(old.key)}" selected>${esc(old.name)} (one tank, saved earlier)</option>` : cur && !String(cur).startsWith('sys:') && !holes.some((l) => l.key === cur) ? `<option value="${esc(cur)}" selected>Tank no longer on the well</option>` : ''}</select><div class="small muted" data-fsys="${i}"></div>`;
    }
    const holeOk = !auto || (t.tx_type === 'loss' && k === 'from_loc');
    const list = locs.filter((l) => l.kind !== 'hole' || holeOk);
    const vNow = (l) => (t.tx_type === 'transfer' && l.kind === 'pit' ? ` — ${vol(l.closing_m3, 1) || 0}${l.capacity_m3 > 0 ? ` of ${vol(l.capacity_m3, 1)}` : ''} ${ul('volume')}` : '');
    const grp = (label, xs) => (xs.length ? `<optgroup label="${esc(label)}">${xs.map((l) => `<option value="${esc(l.key)}" ${cur === l.key ? 'selected' : ''}>${esc(l.name)}${l.code && l.kind !== 'hole' ? ` · ${esc(l.code)}` : ''}${l.pit_type ? ` (${esc(l.pit_type)})` : ''}${esc(vNow(l))}</option>`).join('')}</optgroup>` : '');
    return `<select data-fk="${k}" data-fx="${i}" ${ro ? 'disabled' : ''}><option value="">${k === 'from_loc' ? 'From…' : 'To…'}</option>${grp('Active system', list.filter((l) => l.system !== 'reserve'))}${grp('Reserve and storage', list.filter((l) => l.system === 'reserve'))}</select>`;
  };
  const subSel = (i, t) => {
    const subs = T[t.tx_type].subs.includes(t.sub_type) || !t.sub_type ? T[t.tx_type].subs : [...T[t.tx_type].subs, t.sub_type];
    return `<select data-fk="sub_type" data-fx="${i}" ${ro ? 'disabled' : ''}><option value=""></option>${subs.map((x) => `<option value="${esc(x)}" ${t.sub_type === x ? 'selected' : ''}>${esc(x === 'Correction' ? 'Correction (+ or −)' : x)}</option>`).join('')}</select>`;
  };
  const fluidSel = (i, t, ph = '(no fluid)') => `<select data-fk="fluid_id" data-fx="${i}" ${ro ? 'disabled' : ''}><option value="">${esc(ph)}</option>${fluids.map((f) => `<option value="${f.id}" ${Number(t.fluid_id) === f.id ? 'selected' : ''}>${esc(f.code)} · ${esc(f.name)}${f.status && f.status !== 'Approved' ? ' (draft)' : ''}</option>`).join('')}${t.fluid_id && !fluids.some((f) => f.id === Number(t.fluid_id)) ? `<option value="${esc(t.fluid_id)}" selected>${esc(t.fluid_label || 'Removed fluid')}</option>` : ''}</select>`;
  // Fluid type of a line (OBM, Spud mud…), or a fluid of the fluid master (priced).
  const fluidTypes = [...new Set([...MUD_TYPES, ...locs.map((l) => l.fluid_type)].filter(Boolean))];
  const typeSel = (i, t) => {
    const lab = !t.fluid_id && t.fluid_label ? t.fluid_label : null;
    const types = lab && !fluidTypes.includes(lab) ? [...fluidTypes, lab] : fluidTypes;
    return `<select data-fk="fluid_pick" data-fx="${i}" ${ro ? 'disabled' : ''}><option value="">Fluid type…</option><optgroup label="Fluid type">${types.map((x) => `<option value="t:${esc(x)}" ${lab === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</optgroup>${fluids.length ? `<optgroup label="Fluid master (priced)">${fluids.map((f) => `<option value="f:${f.id}" ${Number(t.fluid_id) === f.id ? 'selected' : ''}>${esc(f.code)} · ${esc(f.name)}${f.status && f.status !== 'Approved' ? ' (draft)' : ''}</option>`).join('')}</optgroup>` : ''}${t.fluid_id && !fluids.some((f) => f.id === Number(t.fluid_id)) ? `<option value="f:${esc(t.fluid_id)}" selected>${esc(t.fluid_label || 'Removed fluid')}</option>` : ''}</select>`;
  };
  const volIn = (i, t) => `<span class="qty"><input data-fk="volume_m3" data-fx="${i}" type="number" step="any" ${t.tx_type === 'adjustment' ? '' : 'min="0"'} value="${esc(dn(t.volume_m3, 'volume'))}" ${ro ? 'readonly' : ''} placeholder="${t.tx_type === 'adjustment' && t.sub_type === 'Correction' ? '+ / −' : '0'}"><span class="u">${esc(ul('volume'))}</span></span>`;
  const fOf = (t) => fluids.find((f) => f.id === Number(t.fluid_id));
  const priceIn = (i, t) => { const f = fOf(t); return `<span class="qty"><input data-fk="unit_price" data-fx="${i}" type="number" step="any" min="0" value="${esc(t.unit_price ?? '')}" placeholder="${esc(f && f.unit_price !== null ? f.unit_price : '')}" ${ro || !t.fluid_id ? 'readonly' : ''} title="Unit price from the fluid master; type to change it for this line"><span class="u" data-fu="${i}">${esc(f ? `/ ${f.unit_size || '?'}` : '')}</span></span>`; };
  const txt = (i, k, v) => `<input data-fk="${k}" data-fx="${i}" value="${esc(v ?? '')}" ${ro ? 'readonly' : ''}>`;
  const rm = (i) => (ro ? '' : `<button class="x" data-frm="${i}" title="Remove">×</button>`);
  const lines = (type) => fl.tx.map((t, i) => [t, i]).filter(([t]) => t.tx_type === type);
  // Distribution of a receipt over the tanks: tank, volume and the role of the tank (Active or Reserve) on this report.
  const distSum = (t) => (t.dist || []).reduce((a, d) => a + (Number(d.volume_m3) || 0), 0);
  const distLeft = (t) => (Number(t.volume_m3) || 0) - distSum(t);
  const distState = (t) => {
    const tot = Number(t.volume_m3) || 0; const s = distSum(t); const left = tot - s;
    const cls = Math.abs(left) < 1e-6 && tot > 0 ? 'ok' : 'warn';
    const msg = Math.abs(left) < 1e-6 ? (tot > 0 ? 'all distributed' : '') : left > 0 ? `${vol(left, 3)} still to distribute` : `${vol(-left, 3)} too much`;
    // Build 86: a row left on "Tank… (all tanks)" is shared over every tank in service of the system when it is checked or saved.
    const all = (t.dist || []).some((d) => !d.to_loc && Number(d.volume_m3) > 0);
    const allMsg = all ? ` · "all tanks": shared over every ${t.system === 'reserve' ? 'Reserve' : 'Active'} tank in service, by the room left in them, when saved` : '';
    return `<span class="fl-dist-sum ${cls}">Distributed ${esc(vol(s, 3) || '0')} of ${esc(vol(tot, 3) || '0')}${msg ? ` · ${esc(msg)}` : ''}${esc(allMsg)}</span>`;
  };
  // Closing volume of a tank with a receipt typed into it, against its capacity: what it holds at the end of the day
  // (without the receipts of this report, from the last check, plus the receipt volumes into it typed now).
  const capMsg = (ix, jx, key, v) => {
    const l = locs.find((x) => x.key === key || (x.members || []).some((m) => m.key === key));
    if (!l || l.kind !== 'pit' || !(l.capacity_m3 > 0) || !(v > 0)) return null;
    const u = (x) => `${vol(x, 2)} ${ul('volume')}`;
    const keys = new Set([l.key, ...(l.members || []).map((m) => m.key)]);
    const other = l.closing_m3 - (l.whole_mud + l.base_fluid + l.water + l.built);
    let rec = 0;
    fl.tx.forEach((t, i) => { if (t.tx_type === 'receipt' && Array.isArray(t.dist)) t.dist.forEach((d, j) => { if (keys.has(d.to_loc) && !(i === ix && j === jx)) rec += Number(d.volume_m3) || 0; }); });
    const end = other + rec + v;
    if (u(end) !== u(l.capacity_m3) && end > l.capacity_m3 + 1e-9) return `${l.name} would hold ${u(end)} at the end of the day, more than its total capacity of ${u(l.capacity_m3)}. Room left: ${u(Math.max(0, l.capacity_m3 - other - rec))}.`;
    return null;
  };
  // The volume is kept: mud may still be moved out of the tank on a later line.
  const capAlert = (m) => toast(`${m} Move some of it out of the tank, or put less into it.`, true);
  // The receipt goes into the Active or the Reserve system first; its tanks are those of that system on this report.
  const sysOf = (t) => {
    if (t.system === 'active' || t.system === 'reserve') return t.system;
    const k = (t.dist || []).map((d) => d.to_loc).find((x) => x && x !== 'hole');
    t.system = k ? roleOf(k) : 'active';
    return t.system;
  };
  const tankSel = (i, j, cur) => {
    const sys = sysOf(fl.tx[i]);
    // Every tank of the well, Active and Reserve (build 49): the system chosen only orders the list and the split buttons.
    const list = locs.filter((l) => l.kind === 'pit' || (l.kind === 'hole' && !auto && cur === 'hole'));
    const opt = (l) => `<option value="${esc(l.key)}" ${cur === l.key ? 'selected' : ''} ${l.status === 'Out of service' && cur !== l.key ? 'disabled' : ''}>${esc(l.name)}${l.code && l.kind !== 'hole' ? ` · ${esc(l.code)}` : ''}${l.pit_type ? ` (${esc(l.pit_type)})` : ''}${l.status === 'Out of service' ? ' – out of service' : ''}</option>`;
    const grp = (label, xs) => (xs.length ? `<optgroup label="${esc(label)}">${xs.map(opt).join('')}</optgroup>` : '');
    const pitsOf = (r) => list.filter((l) => l.kind === 'pit' && roleOf(l.key) === r);
    const capT = (l) => (l.capacity_m3 > 0 ? ` – capacity ${dv(l.capacity_m3, 'volume', 1)} ${ul('volume')}` : '');
    const opt2 = (l) => opt(l).replace('</option>', `${esc(capT(l))}</option>`);
    const grp2 = (label, xs) => (xs.length ? `<optgroup label="${esc(label)}">${xs.map(opt2).join('')}</optgroup>` : '');
    const order = sys === 'reserve' ? [['Reserve system', 'reserve'], ['Active system', 'active']] : [['Active system', 'active'], ['Reserve system', 'reserve']];
    return `<select data-dk="to_loc" data-dx="${i}" data-dj="${j}" ${ro ? 'disabled' : ''}><option value="">${list.length ? 'Tank… (all tanks)' : 'No tanks'}</option>${order.map(([lab, r]) => grp2(lab, pitsOf(r))).join('')}${grp('Hole', list.filter((l) => l.kind === 'hole'))}</select>`;
  };
  const roleSel = (k) => {
    if (!k || k === 'hole') return '<span class="muted small">–</span>';
    const r = roleOf(k); const was = fl.base_roles[k] || r;
    return `<select data-drole="${esc(k)}" class="fl-role ${r}" ${ro ? 'disabled' : ''} title="Status of the tank from this report on: Active (circulated with the active system) or Reserve">${[['active', 'Active'], ['reserve', 'Reserve']].map(([v, l]) => `<option value="${v}" ${r === v ? 'selected' : ''}>${l}</option>`).join('')}</select>${r !== was ? ` <span class="tag">was ${was === 'active' ? 'Active' : 'Reserve'}</span>` : ''}`;
  };
  // Product concentrations of whole mud received: typed on the receipt, else those of the fluid master formulation.
  const cu = FL_CONC_UNITS[fl.concUnit] ? fl.concUnit : 'kg/m3';
  const [cuLabel, cuF] = FL_CONC_UNITS[cu];
  const prodName = (pid) => { const p = (fl.conc_products || []).find((x) => x.id === Number(pid)); return p ? p.name : `Product ${pid}`; };
  const cNum = (k) => (k === null || k === undefined ? '' : +(k / cuF).toFixed(4));
  const concRow = (t, i) => {
    if (!fl.options.whole_mud.includes(t.sub_type)) return '';
    const form = (fl.formulations || {})[t.fluid_id] || [];
    const typed = Array.isArray(t.conc) && t.conc.length;
    const pSel = (j, cur) => `<select data-ck2="product_id" data-cx="${i}" data-cj="${j}" ${ro ? 'disabled' : ''}><option value="">Product…</option>${(fl.conc_products || []).map((p) => `<option value="${p.id}" ${Number(cur) === p.id ? 'selected' : ''}>${esc(p.name)}${p.code ? ` · ${esc(p.code)}` : ''}</option>`).join('')}${cur && !(fl.conc_products || []).some((p) => p.id === Number(cur)) ? `<option value="${esc(cur)}" selected>${esc(prodName(cur))}</option>` : ''}</select>`;
    return `<tr class="fl-dist fl-conc" data-fx="${i}"><td></td><td colspan="7"><div class="fl-dist-box"><span class="fl-dist-h">Product concentration in the whole mud</span>
      ${typed || t.concOpen ? `<table class="compact fl-dist-t"><thead><tr><th>Product</th><th class="num">Concentration (${esc(cuLabel)})</th><th class="num">In this receipt</th><th></th></tr></thead><tbody>
        ${(t.conc || []).map((c, j) => `<tr><td>${pSel(j, c.product_id)}</td><td class="num"><input data-ck2="kgm3" data-cx="${i}" data-cj="${j}" type="number" step="any" min="0" style="width:110px" value="${esc(cNum(c.kgm3))}" ${ro ? 'readonly' : ''} placeholder="0"></td>
          <td class="num calc" data-cmass="${i}:${j}">${c.kgm3 !== null && c.kgm3 !== undefined && Number(t.volume_m3) > 0 ? `${(+(c.kgm3 * Number(t.volume_m3)).toFixed(1)).toLocaleString('en-US')} kg` : ''}</td><td>${ro ? '' : `<button class="x" data-crm="${i}:${j}" type="button" title="Remove">×</button>`}</td></tr>`).join('')}</tbody></table>` : ''}
      <div class="fl-dist-foot">${ro ? '' : `<button class="btn sm" data-cadd="${i}" type="button">+ Product</button>${form.length ? `<button class="btn sm" data-cform="${i}" type="button" title="Fill in the concentrations of the fluid master formulation, to change them">Start from the formulation</button>` : ''}`}
        <select class="fl-cu" data-cunit="1" title="Unit of the concentrations">${Object.entries(FL_CONC_UNITS).map(([k, [l]]) => `<option value="${k}" ${k === cu ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
        <span class="fl-dist-sum ${typed ? 'ok' : ''}">${typed ? `${t.conc.length} product${t.conc.length > 1 ? 's' : ''} typed: used in 15.0 Product concentration` : form.length ? `Not typed: 15.0 uses the formulation, ${esc(form.map((x) => `${x.name} ${cNum(x.kgm3)}`).join(', '))} ${esc(cuLabel)}` : 'Not typed and no formulation: counted as mud with no product (dilution)'}</span></div></div></td><td></td></tr>`;
  };
  const distRow = (t, i) => {
    if (!Array.isArray(t.dist)) t.dist = [{ to_loc: t.to_loc || null, volume_m3: t.volume_m3 ?? null }];
    const sys = sysOf(t);
    return `<tr class="fl-dist" data-fx="${i}"><td></td><td colspan="7"><div class="fl-dist-box"><span class="fl-dist-h">Receive into</span>
      <select data-rsys="${i}" class="fl-role ${sys}" ${ro ? 'disabled' : ''} title="The whole mud goes into the Active or the Reserve system, then into tanks of that system">${[['active', 'Active system'], ['reserve', 'Reserve system']].map(([v, l]) => `<option value="${v}" ${sys === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <span class="fl-dist-h">and distribute into its tanks</span>
      <table class="compact fl-dist-t"><thead><tr><th>Tank</th><th class="num">${uh('Volume', 'volume')}</th><th>Tank status</th><th></th></tr></thead><tbody>
      ${t.dist.map((d, j) => `<tr><td>${tankSel(i, j, d.to_loc)}</td><td class="num"><span class="qty"><input data-dk="volume_m3" data-dx="${i}" data-dj="${j}" type="number" step="any" min="0" value="${esc(dn(d.volume_m3, 'volume'))}" ${ro ? 'readonly' : ''} placeholder="0"><span class="u">${esc(ul('volume'))}</span></span></td>
        <td>${roleSel(d.to_loc)}</td><td>${ro || t.dist.length < 2 ? '' : `<button class="x" data-drm="${i}:${j}" title="Remove this tank">×</button>`}</td></tr>`).join('')}</tbody></table>
      <div class="fl-dist-foot">${ro ? '' : `<button class="btn sm" data-dadd="${i}" type="button">+ Tank</button><button class="btn sm" data-dsplit="even:${i}" type="button" title="The same volume into every ${sys} tank in service">Split evenly</button><button class="btn sm" data-dsplit="vol:${i}" type="button" title="Into every ${sys} tank in service, in proportion to its volume at the start of the day">Split by tank volume</button>`}<span data-dsum="${i}">${distState(t)}</span></div></div></td><td></td></tr>`;
  };
  // A loss from the Active or the Reserve system: the user takes it from tanks of that system.
  const lossSys = (t) => (t.tx_type === 'loss' && typeof t.from_loc === 'string' && t.from_loc.startsWith('sys:') ? t.from_loc.slice(4) : null);
  const lossTanks = (sys) => locs.filter((l) => l.kind === 'pit' && roleOf(l.key) === sys && l.status !== 'Out of service');
  const ldSum = (t) => (t.dist || []).reduce((a, d) => a + (Number(d.volume_m3) || 0), 0);
  const ldState = (t) => {
    const tot = Number(t.volume_m3) || 0; const s = ldSum(t); const left = tot - s;
    const ok = Math.abs(left) < 1e-6 && tot > 0;
    const msg = Math.abs(left) < 1e-6 ? (tot > 0 ? 'all taken from tanks' : '') : left > 0 ? `${vol(left, 3)} still to take from a tank` : `${vol(-left, 3)} too much`;
    return `<span class="fl-dist-sum ${ok ? 'ok' : 'warn'}">Taken ${esc(vol(s, 3) || '0')} of ${esc(vol(tot, 3) || '0')}${msg ? ` · ${esc(msg)}` : ''}</span>`;
  };
  const lossDistRow = (t, i) => {
    const sys = lossSys(t);
    if (!sys) return '';
    if (!Array.isArray(t.dist)) t.dist = [{ from_loc: null, volume_m3: t.volume_m3 ?? null }];
    const list = lossTanks(sys); const sysName = sys === 'active' ? 'Active' : 'Reserve';
    const after = (k) => { const l = locs.find((x) => x.key === k); return l ? vol(l.closing_m3) : ''; };
    const tankSelL = (j, cur) => `<select data-ldk="from_loc" data-ldx="${i}" data-ldj="${j}" ${ro ? 'disabled' : ''}><option value="">${list.length ? 'Tank…' : `No ${sysName} tanks`}</option>${list.map((l) => `<option value="${esc(l.key)}" ${cur === l.key ? 'selected' : ''}>${esc(l.name)}${l.code ? ` · ${esc(l.code)}` : ''}${l.pit_type ? ` (${esc(l.pit_type)})` : ''}</option>`).join('')}${cur && !list.some((l) => l.key === cur) ? `<option value="${esc(cur)}" selected>${esc((locs.find((l) => l.key === cur) || {}).name || 'Tank no longer on the well')} (not ${sysName})</option>` : ''}</select>`;
    return `<tr class="fl-dist" data-fx="${i}"><td></td><td colspan="5"><div class="fl-dist-box"><span class="fl-dist-h">Take the loss from tanks of the ${sysName} system</span>
      <table class="compact fl-dist-t"><thead><tr><th>Tank</th><th class="num">${uh('Volume lost', 'volume')}</th><th class="num">${uh('Closing', 'volume')}</th><th></th></tr></thead><tbody>
      ${t.dist.map((d, j) => `<tr><td>${tankSelL(j, d.from_loc)}</td><td class="num"><span class="qty"><input data-ldk="volume_m3" data-ldx="${i}" data-ldj="${j}" type="number" step="any" min="0" value="${esc(dn(d.volume_m3, 'volume'))}" ${ro ? 'readonly' : ''} placeholder="0"><span class="u">${esc(ul('volume'))}</span></span></td>
        <td class="num calc" data-ldc="${esc(d.from_loc || '')}">${esc(d.from_loc ? after(d.from_loc) : '')}</td><td>${ro || t.dist.length < 2 ? '' : `<button class="x" data-lrm="${i}:${j}" title="Remove this tank">×</button>`}</td></tr>`).join('')}</tbody></table>
      <div class="fl-dist-foot">${ro ? '' : `<button class="btn sm" data-ladd="${i}" type="button">+ Tank</button><button class="btn sm" data-lsplit="${i}" type="button" title="Over every ${sysName} tank in service, in proportion to its volume">Split by tank volume</button>`}<span data-lsum="${i}">${ldState(t)}</span></div></div></td><td></td></tr>`;
  };
  const secIn = (i, t) => `<td>${secLinkSel('data-fk', 'data-fx', i, t.section_id, fl, ro)}</td>`;
  const head = {
    receipt: `<th>Source</th><th>Fluid (fluid master)</th><th class="num">Volume received</th><th class="num">Unit price</th><th class="num">Cost</th><th>Interval / section</th><th>Reference (ticket)</th><th>Remarks</th><th></th>`,
    transfer: `<th>From</th><th>To</th><th>Direction</th><th class="num">Volume</th><th>Closing of both tanks (${esc(ul('volume'))})</th><th>Fluid type</th><th>Interval / section</th><th>Remarks</th><th></th>`,
    loss: '<th>Kind of loss</th><th>From</th><th class="num">Volume</th><th>Fluid type</th><th>Interval / section</th><th>Remarks</th><th></th>',
    transfer_out: '<th>To</th><th>From</th><th class="num">Volume</th><th>Fluid type</th><th class="num">Unit rate</th><th class="num">Value</th><th>Interval / section</th><th>Reference (ticket, destination)</th><th>Remarks</th><th></th>',
    adjustment: '<th>Reason</th><th>Pit</th><th class="num">Volume</th><th>Remarks</th><th></th>',
  };
  const row = {
    receipt: (t, i) => `<td>${subSel(i, t)}</td><td>${fluidSel(i, t, fl.options.whole_mud.includes(t.sub_type) ? 'Choose the fluid…' : '(none)')}</td><td class="num">${volIn(i, t)}</td><td class="num">${priceIn(i, t)}</td><td class="num calc" data-fc="${i}"></td>${secIn(i, t)}<td>${txt(i, 'reference', t.reference)}</td><td>${txt(i, 'remarks', t.remarks)}</td><td>${rm(i)}</td>`,
    transfer: (t, i) => `<td>${locSel(i, 'from_loc', t.from_loc, t)}</td><td>${locSel(i, 'to_loc', t.to_loc, t)}</td><td data-fdir="${i}">${xferDir(locs, t.from_loc, t.to_loc)}</td><td class="num">${volIn(i, t)}</td><td class="calc small" data-fxa="${i}">${xferAfter(locs, t.from_loc, t.to_loc)}</td><td>${typeSel(i, t)}</td>${secIn(i, t)}<td>${txt(i, 'remarks', t.remarks)}</td><td>${rm(i)}</td>`,
    loss: (t, i) => `<td>${subSel(i, t)}</td><td>${locSel(i, 'from_loc', t.from_loc, t)}</td><td class="num">${volIn(i, t)}</td><td>${typeSel(i, t)}</td>${secIn(i, t)}<td>${txt(i, 'remarks', t.remarks)}</td><td>${rm(i)}</td>`,
    transfer_out: (t, i) => `<td>${subSel(i, t)}</td><td>${locSel(i, 'from_loc', t.from_loc, t)}</td><td class="num">${volIn(i, t)}</td><td>${typeSel(i, t)}</td><td class="num">${priceIn(i, t)}</td><td class="num calc" data-fc="${i}"></td>${secIn(i, t)}<td>${txt(i, 'reference', t.reference)}</td><td>${txt(i, 'remarks', t.remarks)}</td><td>${rm(i)}</td>`,
    adjustment: (t, i) => `<td>${subSel(i, t)}</td><td>${locSel(i, 'to_loc', t.to_loc, t)}</td><td class="num">${volIn(i, t)}</td><td>${txt(i, 'remarks', t.remarks)}</td><td>${rm(i)}</td>`,
  };
  const sub = fl.sub;
  const L = lines(sub);
  const pits = locs.filter((l) => l.kind === 'pit');
  const lg = fl.legacy;
  const fmtN = (v) => (v === null || v === undefined ? '–' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 1 }));
  body.innerHTML = `${secHead('2.14', `<span class="muted sec-sub">${pits.length} pits and the hole · opening ${fl.prev_report_no ? `from report #${esc(fl.prev_report_no)}` : 'from the initial pit volumes (first report)'}</span><span class="spacer"></span>${invButton()}`)}
    <div id="txPick"></div>
    ${lg ? `<div class="notice">Volumes typed on the old screen for this report (${esc(fl.legacy_unit)}): active ${esc(fmtN(lg.active))}, reserve ${esc(fmtN(lg.reserve))}, hole ${esc(fmtN(lg.hole))}. Enter the day's movements below, or the measured volume of each pit; saving replaces the old figures.</div>` : ''}
    ${!pits.length ? '<div class="notice">No mud pits for this well yet. Add them in Rig equipment → Mud pit configuration (type, size and initial volume).</div>' : ''}
    ${!fluids.length ? '<div class="notice">No fluids in the fluid master of this well yet. Add the whole mud formulations in Products and people → OBM Master and assign them to the well: they are offered here with their price.</div>' : ''}
    ${sub === 'transfer' && !ro ? xferBox(fl, pits) : ''}${sub === 'loss' && !ro ? '<div id="lossBox"></div>' : ''}
    ${sub === 'empty' ? '<div id="flEmpty"></div>' : sub === 'mix' ? '<div id="flMix"></div>' : sub === 'conv' ? '<div id="flConv" class="cv-wrap"></div>' : sub === 'history' ? '<div id="flHist"></div>' : `<div class="checks"><table class="edit inv-table fl-table" id="flT"><thead><tr>${head[sub]}</tr></thead><tbody>
      ${L.map(([t, i]) => `<tr data-fx="${i}" ${sub === 'receipt' ? 'class="fl-rc"' : ''}>${row[sub](t, i)}</tr>${sub === 'receipt' ? distRow(t, i) + concRow(t, i) : sub === 'loss' ? lossDistRow(t, i) : ''}`).join('') || `<tr><td colspan="11" class="empty">No ${esc(FL_SUBS.find((x) => x[0] === sub)[1].toLowerCase())} on this report yet.</td></tr>`}</tbody></table></div>
    ${ro ? '' : `<div class="toolbar" style="margin-top:8px"><button class="btn sm primary" id="flAdd">${esc(FL_SUBS.find((x) => x[0] === sub)[2])}</button></div>`}`}
    <div id="txToday"></div>
    <div class="bal-today"><div class="bal-bar"><b class="bt-h">Today's volume balance</b><span id="flBalChip"></span><span class="spacer"></span><button class="btn primary bal-btn" id="flBalBtn" type="button">✓ Check volume balance</button></div>
      <div id="flBalToday"></div></div>
    <div id="flBal"></div>
    ${foldBox(fl, 'hole', 'Mud for the well', '<div id="flHole"></div>', { id: 'flHoleSum', open: sub === 'mix' })}
    ${foldBox(fl, 'pits', 'Volume by pit: opening to closing', `<div class="checks"><table class="data compact inv-stock fl-loc" id="flLoc"><thead><tr><th>Location</th><th>Status</th><th class="num">${uh('Capacity', 'volume')}</th><th class="num">${uh('Opening', 'volume')}</th><th class="num">Base fluid</th><th class="num">Water</th><th class="num">Products</th><th class="num">Weight. mat.</th><th class="num">Mixed</th><th class="num">Whole mud</th><th class="num">Transfers</th><th class="num">Sent out</th><th class="num">Losses</th><th class="num">Adj.</th><th class="num">${uh('Closing', 'volume')}</th><th class="num">Full</th><th class="num">${uh('Measured', 'volume')}</th><th class="num">Diff.</th><th></th></tr></thead>
      <tbody>${locs.map((l) => `<tr data-lk="${esc(l.key)}"><td>${flSwatch(l)}<b>${esc(l.name)}</b> <span class="muted small">${esc(l.kind === 'hole' ? (auto ? 'calculated' : 'hole') : l.equalized ? `equalized: ${l.members.map((m) => m.name).join(' + ')}` : l.pit_type || '')}</span>${l.status === 'Out of service' ? ' <span class="tag">out of service</span>' : ''}</td>
        <td>${l.kind === 'pit' ? roleSel(l.key) : '<span class="muted small">–</span>'}</td><td class="num cap" title="Total capacity of the tank (Mud pit configuration)">${l.kind === 'pit' && l.capacity_m3 > 0 ? `<b>${esc(vol(l.capacity_m3))}</b>` : ''}</td>
        ${['opening', 'base_fluid', 'water', 'product', 'weight', 'mixed', 'whole_mud', 'transfers', 'sent_out', 'loss', 'adj'].map((k) => `<td class="num" data-c="${k}"></td>`).join('')}<td class="num close" data-c="closing"></td><td class="num" data-c="fill"></td>
        <td class="num">${l.kind === 'hole' && auto ? '' : `<input class="fl-meas" data-fm="${esc(l.key)}" type="number" step="any" min="0" value="${esc(dn(fl.measured[l.key], 'volume'))}" ${ro ? 'readonly' : ''} placeholder="${l.kind === 'pit' && l.capacity_m3 > 0 ? `of ${esc(vol(l.capacity_m3, 1))}` : 'strapped'}" title="${l.kind === 'pit' && l.capacity_m3 > 0 ? `Strapped volume; the tank holds ${esc(vol(l.capacity_m3))} ${esc(ul('volume'))}` : 'Strapped volume'}">`}</td><td class="num" data-c="diff"></td>
        <td>${ro ? '' : `<button class="btn sm hidden" data-fbook="${esc(l.key)}" type="button" title="Add a correction so the closing volume equals the measured volume">Book</button>`}</td></tr>`).join('')}</tbody>
      <tfoot id="flLocFoot"></tfoot></table></div>
    <label class="check-line"><input type="checkbox" id="flTreat" ${fl.include_treatment ? 'checked' : ''} ${ro ? 'disabled' : ''}><span>Count the volume of the products used today, fresh mix and treatment (<span id="flTreatV"></span>)</span></label>${ro ? '' : '<div class="toolbar hidden" id="flBookBar" style="margin-top:8px"><button class="btn sm primary" id="flBookAll" type="button">Book all the differences</button><span class="muted small" id="flBookTxt"></span></div>'}`, { open: true, note: 'type the strapped volume of a tank under Measured' })}
    ${foldBox(fl, 'kpi', "Today's volumes, by system and fluid type", '<div class="pump-kpis" id="flKpis"></div><div class="checks" id="flFluid"></div>', { id: 'flKpiSum' })}
    ${foldBox(fl, 'stock', 'Whole mud stock', '<div class="checks" id="flStock"></div>')}
    ${foldBox(fl, 'eq', 'Equalized tanks', '<div id="flEq"></div>')}
    ${foldBox(fl, 'other', 'Fluids in the well other than mud', '<div id="flOther"></div>')}
    ${foldBox(fl, 'ledger', 'History of one tank', `<div class="toolbar" style="gap:10px;align-items:flex-end"><div class="field"><label>Inventory</label><select id="flLgCat"><option value="active">Active inventory</option><option value="reserve">Reserve inventory</option></select></div>
      <div class="field"><label>Tank</label><select id="flLgTank"></select></div><span class="muted small">Saved reports of the well, oldest first. The balance after a report is the opening of the next one.</span></div>
    <div class="checks" id="flLedger"></div>`)}
    <ul class="hint" style="line-height:1.6">
      <li>Closing = opening + mixed (base fluid + water + products + weighting material) + whole mud received ± transfers − sent out − losses ± adjustments. The opening is the closing volume of the previous report (on the first report, the initial volume of each pit). Changing an earlier report changes the reports after it.</li>
      <li>Products and weighting material: what Daily product usage puts into each pit (fresh mix and treatment), as weight ÷ density or the liquid volume.</li>
      <li>Hole volume = hole capacity − pipe displacement (= annular volume + drill string capacity + below the bit), from 1.0 Well information (MD), 2.0 Cased hole, 3.0 Open hole (with washout) and 5.0 BHA. The mud the well takes today (new hole and hole losses) comes from the Active or the Reserve system, as chosen under Hole volume: first the part of a mix put into the hole (Mixing → + Hole), then the tanks of that system in proportion to what each holds. To change what a tank holds after that, use Tank transfers.</li>
      <li>Whole mud received: fluid and unit price from the fluid master (Products and people → OBM Master, assigned to the well); cost = volume ÷ price unit × unit price, part of the daily cost. Fluid stock = whole mud on location not yet in the active system: opening + received − used (into the active pits or the hole) − backload − lost.</li>
      <li>Active system = Active and Suction pits; circulating volume = active system + hole.</li>
      <li>Receipt: enter the volume received, choose whether it goes into the Active system or the Reserve system, then distribute it over the tanks or pits of that system (type each volume, or use Split evenly / Split by tank volume); the volumes in the tanks must add up to the volume received. A tank out of service cannot receive fluid, and every tank must close the day within its total capacity (more may be put in when mud also leaves it the same day). The products of the received mud go into each tank with its share, so the concentrations follow.</li>
      <li>Equalized tanks: tanks of one system opened to each other can be equalized under a new name (Equalized tanks → + Equalize tanks). From that report on they are one tank everywhere (receipts, transfers, losses, product usage, the DMR) with the volume and capacity of its tanks added up; at the end of each day the tanks are levelled (each holds its share by capacity) and mixed (same concentration). Unequalize to have them back under their own names, each with its share of the volume.</li>
      <li>Tank status: every tank is Active (circulated with the active system) or Reserve. It starts from the pit type of the Well configuration (Active and Suction pits are Active, every other type Reserve) and can be changed on a receipt; the change holds from this report on, until another report changes it. A tank put into the Active system mixes into it (15.0 Product concentration).</li>
      <li>Interval / section: the hole section a line is for, used by the RECAP; "Report section" follows the hole section of the report. A transfer out with a fluid keeps its unit rate: the backload value is shown on the line and in the RECAP (monthly fluid transactions), without crediting the daily cost.</li>
    </ul>`;
  body._flCb = cb; body._fl = fl;
  bindFolds(body, fl);
  if (cb.txn) cb.txn();
  fluidsRefresh(body, fl, c);
  fluidLedger(body, fl, c.locations);
  // 6 Transaction history: saved lines of the well with undo.
  if (fl.histCount === null || fl.histCount === undefined) call('transactionHistory', fl.well_id, { kind: 'fluid' }).then((x) => { fl.histCount = x.rows.length; const e = $('#flHistCnt', body); if (e) e.textContent = fl.histCount; }).catch(() => {});
  if (sub === 'history' && cb.history) txHistoryPanel($('#flHist', body), { key: 'fluid', wellId: fl.well_id, ...cb.history });
  // Mixing (moved here from 13.0 in build 49): the mixes of the report, drawn by the report window.
  if (sub === 'mix' && cb.mix) cb.mix($('#flMix', body));
  if (sub === 'conv') convPanel($('#flConv', body), fl, cb);
  const goInv = $('[data-goinv]', body); if (goInv) goInv.onclick = () => cb.openInv();
  if ($('#flBalChip', body)) $('#flBalChip', body).onclick = () => $('#flBalBtn', body).click();
  $('#flBalBtn', body).onclick = () => { fl.showBal = true; fluidsRefresh(body, fl, cb.getCheck()); const p = $('#flBal', body); if (p) p.scrollIntoView({ block: 'nearest' }); };
  // Product concentrations of whole mud received.
  $$('[data-ck2]', body).forEach((el) => { el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
    const t = fl.tx[Number(el.dataset.cx)]; const c = t.conc[Number(el.dataset.cj)];
    if (el.dataset.ck2 === 'product_id') { c.product_id = el.value ? Number(el.value) : null; cb.changed(false); return; }
    c.kgm3 = el.value === '' ? null : Number(el.value) * cuF;
    const m = $(`[data-cmass="${el.dataset.cx}:${el.dataset.cj}"]`, body); if (m) m.textContent = c.kgm3 !== null && Number(t.volume_m3) > 0 ? `${(+(c.kgm3 * Number(t.volume_m3)).toFixed(1)).toLocaleString('en-US')} kg` : '';
    cb.changed(false);
  }); });
  $$('[data-cadd]', body).forEach((b) => { b.onclick = () => { const t = fl.tx[Number(b.dataset.cadd)]; if (!Array.isArray(t.conc)) t.conc = []; t.conc.push({ product_id: null, kgm3: null }); t.concOpen = true; cb.changed(true); }; });
  $$('[data-cform]', body).forEach((b) => { b.onclick = () => {
    const t = fl.tx[Number(b.dataset.cform)]; const form = (fl.formulations || {})[t.fluid_id] || [];
    if (Array.isArray(t.conc) && t.conc.length && !window.confirm('Replace the concentrations typed on this receipt with those of the formulation?')) return;
    t.conc = form.map((x) => ({ product_id: x.product_id, kgm3: x.kgm3 })); t.concOpen = true; cb.changed(true);
  }; });
  $$('[data-crm]', body).forEach((b) => { b.onclick = () => { const [i, j] = b.dataset.crm.split(':').map(Number); fl.tx[i].conc.splice(j, 1); cb.changed(true); }; });
  $$('[data-cunit]', body).forEach((el) => { el.onchange = () => { fl.concUnit = el.value; fluidsTab(body, fl, cb); }; });
  if ($('#lossBox', body)) mountLossBox($('#lossBox', body), fl, cb);
  if ($('#flEmpty', body)) mountEmptyBox($('#flEmpty', body), fl, cb);
  // Transfer between tanks: from, to and the volume, checked against the tanks before it is added as a line.
  if ($('#xfAdd', body)) {
    const q = fl.xfer;
    const prev = () => { const ck = cb.getCheck(); const e = $('#xfPrev', body); if (e) e.innerHTML = xferPreview(ck.tanks || ck.locations, q); };
    $('#xfFrom', body).onchange = (e) => { q.from = e.target.value || null; prev(); };
    $('#xfTo', body).onchange = (e) => { q.to = e.target.value || null; prev(); };
    $('#xfVol', body).oninput = (e) => { q.vol = cv(e.target.value, 'volume'); prev(); };
    $('#xfAll', body).onclick = () => {
      const ck = cb.getCheck(); const a = (ck.tanks || ck.locations).find((l) => l.key === q.from);
      if (!a) { toast('Choose the tank to transfer from first.', true); return; }
      q.vol = Math.max(0, Number(a.closing_m3) || 0); $('#xfVol', body).value = dn(q.vol, 'volume'); prev();
    };
    $('#xfAdd', body).onclick = () => {
      const ck = cb.getCheck(); const L = ck.tanks || ck.locations;
      const bad = xferProblems(L, q);
      if (bad.length) { toast(bad.join(' '), true); return; }
      const a = L.find((l) => l.key === q.from);
      fl.tx.push({ tx_type: 'transfer', sub_type: null, from_loc: q.from, to_loc: q.to, volume_m3: q.vol, fluid_id: null, fluid_label: a.fluid_type || null, unit_price: null, section_id: null, reference: null, remarks: null, entered_at: nowStamp() });
      const w = xferWarn(L, q);
      toast(`Transfer added: ${dv(q.vol, 'volume', 2)} ${ul('volume')} from ${a.name} to ${(L.find((l) => l.key === q.to) || {}).name}.${w ? ` ${w}` : ''} Save the report to keep it.`, !!w);
      fl.xfer = { from: q.from, to: q.to, vol: null };
      cb.changed(true);
    };
    prev();
  }
  if ($('#flAdd', body)) $('#flAdd', body).onclick = () => {
    const last = [...fl.tx].reverse().find((t) => t.tx_type === sub);
    const t = { entered_at: nowStamp(), tx_type: sub, sub_type: last ? last.sub_type : (T[sub].subs[0] || null), from_loc: last ? last.from_loc : null, to_loc: last ? last.to_loc : null, volume_m3: null, fluid_id: null, unit_price: null, section_id: last ? last.section_id || null : null, reference: null, remarks: null };
    if (sub === 'transfer') t.sub_type = null;
    if (sub === 'receipt') {
      t.fluid_id = last ? last.fluid_id : (fluids.length === 1 ? fluids[0].id : null);
      // One tank to start with: the first tank of the last receipt.
      const k0 = last && Array.isArray(last.dist) && last.dist[0] ? last.dist[0].to_loc : null;
      delete t.to_loc; delete t.from_loc;
      t.system = last ? sysOf(last) : 'active';
      const one = inSysF(t.system);
      const k = k0 && locs.some((l) => l.key === k0 && l.status !== 'Out of service' && roleOf(l.key) === t.system) ? k0 : one.length === 1 ? one[0].key : null;
      t.dist = [{ to_loc: k, volume_m3: null }];
    }
    if (sub === 'loss' && !last) { t.sub_type = 'Shakers / hydroclones'; t.from_loc = 'sys:active'; }
    if (sub === 'loss' && String(t.from_loc || '').startsWith('sys:')) t.dist = [{ from_loc: null, volume_m3: null }];
    if (sub === 'loss' && last && last.from_loc && !String(last.from_loc).startsWith('sys:') && last.from_loc !== 'hole') t.from_loc = 'sys:active';
    if (sub !== 'receipt' && !t.fluid_id) t.fluid_label = last ? (last.fluid_id ? null : last.fluid_label || null) : ((locs.find((l) => l.system === 'active' && l.fluid_type) || {}).fluid_type || null);
    if (sub !== 'receipt' && last && last.fluid_id) t.fluid_id = last.fluid_id;
    fl.tx.push(t);
    cb.changed(true).then(() => { const v = $$('#flT [data-fk="volume_m3"]', body); if (v.length) v[v.length - 1].focus(); });
  };
  $$('[data-frm]', body).forEach((b) => { b.onclick = () => { if (!askDelete('this line')) return; fl.tx.splice(Number(b.dataset.frm), 1); cb.changed(true); }; });
  $$('[data-fk]', body).forEach((el) => {
    el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
      const t = fl.tx[Number(el.dataset.fx)];
      const k = el.dataset.fk;
      if (k === 'fluid_pick') {
        const v = el.value;
        if (v.startsWith('f:')) { t.fluid_id = Number(v.slice(2)); t.fluid_label = null; } else { t.fluid_id = null; t.fluid_label = v.startsWith('t:') ? v.slice(2) : null; }
        t.unit_price = null; cb.changed(true); return;
      }
      t[k] = k === 'volume_m3' ? cv(el.value, 'volume') : ['fluid_id', 'unit_price', 'section_id'].includes(k) ? (el.value === '' ? null : Number(el.value)) : (el.value === '' ? null : el.value);
      // A new fluid takes the master price; a downhole loss comes out of the hole.
      if (k === 'fluid_id') { t.unit_price = null; cb.changed(true); return; }
      // A receipt into one tank: the tank takes the whole volume received.
      if (k === 'volume_m3' && t.tx_type === 'receipt' && Array.isArray(t.dist)) {
        if (t.dist.length === 1) { t.dist[0].volume_m3 = t.volume_m3; const e = $(`[data-dk="volume_m3"][data-dx="${el.dataset.fx}"][data-dj="0"]`, body); if (e) e.value = dn(t.volume_m3, 'volume'); }
        const s = $(`[data-dsum="${el.dataset.fx}"]`, body); if (s) s.innerHTML = distState(t);
      }
      if (k === 'sub_type' && t.tx_type === 'loss' && fl.options.from_hole.includes(t.sub_type) && t.from_loc !== 'hole') { t.from_loc = 'hole'; delete t.dist; cb.changed(true); return; }
      if (k === 'from_loc' && t.tx_type === 'loss') {
        if (lossSys(t)) { const list = lossTanks(lossSys(t)); t.dist = [{ from_loc: list.length === 1 ? list[0].key : null, volume_m3: t.volume_m3 ?? null }]; } else delete t.dist;
        cb.changed(true); return;
      }
      if (k === 'volume_m3' && lossSys(t) && Array.isArray(t.dist)) {
        if (t.dist.length === 1) { t.dist[0].volume_m3 = t.volume_m3; const e = $(`[data-ldk="volume_m3"][data-ldx="${el.dataset.fx}"][data-ldj="0"]`, body); if (e) e.value = dn(t.volume_m3, 'volume'); }
        const s = $(`[data-lsum="${el.dataset.fx}"]`, body); if (s) s.innerHTML = ldState(t);
      }
      cb.changed(false);
    });
  });
  // A receipt into one tank: the volume received must fit the tank.
  $$('[data-fk="volume_m3"]', body).forEach((el) => {
    const ix = Number(el.dataset.fx); const t = fl.tx[ix];
    if (t.tx_type !== 'receipt') return;
    el.addEventListener('change', () => {
      if (!Array.isArray(t.dist) || t.dist.length !== 1) return;
      const m = capMsg(ix, 0, t.dist[0].to_loc, Number(t.volume_m3));
      if (m) capAlert(m);
    });
  });
  // Distribution of the receipts and the status of the tanks.
  $$('[data-dk]', body).forEach((el) => {
    el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
      const t = fl.tx[Number(el.dataset.dx)]; const d = t.dist[Number(el.dataset.dj)];
      if (el.dataset.dk === 'to_loc') {
        const m = capMsg(Number(el.dataset.dx), Number(el.dataset.dj), el.value, Number(d.volume_m3));
        if (m) capAlert(m);
        d.to_loc = el.value || null; cb.changed(true); return;
      }
      d.volume_m3 = cv(el.value, 'volume');
      const s = $(`[data-dsum="${el.dataset.dx}"]`, body); if (s) s.innerHTML = distState(t);
      cb.changed(false);
    });
    if (el.dataset.dk !== 'volume_m3') return;
    const ix = Number(el.dataset.dx); const jx = Number(el.dataset.dj);
    el.addEventListener('change', () => {
      const t = fl.tx[ix]; const d = t.dist[jx];
      const m = capMsg(ix, jx, d.to_loc, Number(d.volume_m3));
      if (m) capAlert(m);
    });
  });
  $$('[data-dadd]', body).forEach((b) => { b.onclick = () => {
    const t = fl.tx[Number(b.dataset.dadd)]; const left = distLeft(t);
    const used = new Set(t.dist.map((d) => d.to_loc));
    const next = locs.find((l) => l.kind === 'pit' && !used.has(l.key) && l.status !== 'Out of service' && roleOf(l.key) === sysOf(t));
    t.dist.push({ to_loc: next ? next.key : null, volume_m3: left > 1e-9 ? left : null });
    cb.changed(true);
  }; });
  // System of a receipt: tanks of the other system are taken off; a system with one tank in service takes it all.
  const inSysF = (sys) => locs.filter((l) => l.kind === 'pit' && roleOf(l.key) === sys && l.status !== 'Out of service');
  $$('[data-rsys]', body).forEach((el) => { el.addEventListener('change', () => {
    const t = fl.tx[Number(el.dataset.rsys)];
    t.system = el.value;
    t.dist = (t.dist || []).filter((d) => d.to_loc && d.to_loc !== 'hole' && roleOf(d.to_loc) === t.system);
    const list = inSysF(t.system);
    if (!t.dist.length) t.dist = [{ to_loc: list.length === 1 ? list[0].key : null, volume_m3: t.volume_m3 ?? null }];
    if (t.dist.length === 1) t.dist[0].volume_m3 = t.volume_m3 ?? null;
    cb.changed(true);
  }); });
  $$('[data-dsplit]', body).forEach((b) => { b.onclick = () => {
    const [how, ix] = b.dataset.dsplit.split(':'); const t = fl.tx[Number(ix)];
    const list = inSysF(sysOf(t));
    if (!list.length) { toast(`No ${t.system} tanks in service on this report.`, true); return; }
    if (!(Number(t.volume_m3) > 0)) { toast('Enter the volume received first.', true); return; }
    const w = list.map((l) => (how === 'vol' ? Math.max(0, Number(l.opening_m3) || 0) : 1));
    const W = w.reduce((a, v) => a + v, 0);
    if (how === 'vol' && !(W > 0)) toast('The tanks are empty at the start of the day: split evenly.');
    // The last tank takes what is left, so the parts add up to the volume received exactly.
    let put = 0;
    const next = list.map((l, k) => { const v = k === list.length - 1 ? Number(t.volume_m3) - put : +(Number(t.volume_m3) * (W > 0 ? w[k] / W : 1 / list.length)).toFixed(9); put += v; return { to_loc: l.key, volume_m3: v }; });
    // A tank of the split that would close over its capacity is named; the volumes can be changed.
    t.dist = next.map(() => ({ to_loc: null, volume_m3: null }));
    const over = []; next.forEach((d, j) => { const m = capMsg(Number(ix), j, d.to_loc, d.volume_m3); if (m) over.push(m); t.dist[j] = d; });
    if (over.length) capAlert(over.join(' '));
    cb.changed(true);
  }; });
  $$('[data-drm]', body).forEach((b) => { b.onclick = () => { const [i, j] = b.dataset.drm.split(':').map(Number); fl.tx[i].dist.splice(j, 1); cb.changed(true); }; });
  // A loss from the Active or the Reserve system: tanks and volumes taken from them.
  $$('[data-ldk]', body).forEach((el) => {
    el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
      const t = fl.tx[Number(el.dataset.ldx)]; const d = t.dist[Number(el.dataset.ldj)];
      if (el.dataset.ldk === 'from_loc') {
        if (el.value && t.dist.some((x, j) => j !== Number(el.dataset.ldj) && x.from_loc === el.value)) { toast('This tank is already in the list: change its volume.', true); el.value = d.from_loc || ''; return; }
        d.from_loc = el.value || null; cb.changed(true); return;
      }
      d.volume_m3 = cv(el.value, 'volume');
      const s = $(`[data-lsum="${el.dataset.ldx}"]`, body); if (s) s.innerHTML = ldState(t);
      cb.changed(false);
    });
  });
  $$('[data-ladd]', body).forEach((b) => { b.onclick = () => {
    const t = fl.tx[Number(b.dataset.ladd)]; const left = (Number(t.volume_m3) || 0) - ldSum(t);
    const used = new Set(t.dist.map((d) => d.from_loc));
    const next = lossTanks(lossSys(t)).find((l) => !used.has(l.key));
    t.dist.push({ from_loc: next ? next.key : null, volume_m3: left > 1e-9 ? left : null });
    cb.changed(true);
  }; });
  $$('[data-lrm]', body).forEach((b) => { b.onclick = () => { const [i, j] = b.dataset.lrm.split(':').map(Number); fl.tx[i].dist.splice(j, 1); cb.changed(true); }; });
  $$('[data-lsplit]', body).forEach((b) => { b.onclick = () => {
    const t = fl.tx[Number(b.dataset.lsplit)]; const list = lossTanks(lossSys(t));
    if (!(Number(t.volume_m3) > 0)) { toast('Enter the volume lost first.', true); return; }
    // Volume of each tank before this loss: its closing now plus what this line takes from it.
    const w = list.map((l) => Math.max(0, (Number(l.closing_m3) || 0) + t.dist.filter((d) => d.from_loc === l.key).reduce((a, d) => a + (Number(d.volume_m3) || 0), 0)));
    const W = w.reduce((a, v) => a + v, 0);
    if (!(W > 0)) { toast('The tanks of this system are empty.', true); return; }
    const take = list.map((l, k) => ({ l, w: w[k] })).filter((x) => x.w > 0);
    let put = 0;
    t.dist = take.map((x, k) => { const v = k === take.length - 1 ? Number(t.volume_m3) - put : +(Number(t.volume_m3) * x.w / W).toFixed(9); put += v; return { from_loc: x.l.key, volume_m3: v }; });
    cb.changed(true);
  }; });
  $$('[data-drole]', body).forEach((el) => { el.addEventListener('change', () => {
    const t = locs.find((l) => l.key === el.dataset.drole);
    for (const k of t && t.members ? t.members.map((m) => m.key) : [el.dataset.drole]) { if (el.value === (fl.base_roles[k] || null)) delete fl.roles[k]; else fl.roles[k] = el.value; }
    cb.changed(true);
  }); });
  $$('[data-fm]', body).forEach((el) => { el.addEventListener('input', () => { const v = cv(el.value, 'volume'); if (v === null) delete fl.measured[el.dataset.fm]; else fl.measured[el.dataset.fm] = v; cb.changed(false); }); });
  $$('[data-fbook]', body).forEach((b) => { b.onclick = () => {
    bookMeasured(fl, cb, [b.dataset.fbook]);
  }; });
  if ($('#flBookAll', body)) $('#flBookAll', body).onclick = () => bookMeasured(fl, cb, measuredOff(cb.getCheck()).map((l) => l.key));
  if ($('#flTreat', body)) $('#flTreat', body).onchange = (e) => { fl.include_treatment = e.target.checked; cb.changed(false); };
  // The system the hole is filled from (redrawn with the figures): one listener for the section body.
  body._flCb = cb; body._fl = fl;
  if (!body._flFillBound) {
    body._flFillBound = true;
    body.addEventListener('click', (e) => {
      const f = body._fl; if (!f) return;
      if (e.target.closest('[data-gomixing]')) { f.sub = 'mix'; fluidsTab(body, f, body._flCb); const m = $('#flMix', body); if (m) m.scrollIntoView({ block: 'start' }); return; }
      const c = e.target.closest('[data-fillsys]'); const au = e.target.closest('[data-fillauto]');
      if (au) { f.fill_dist = []; body._flCb.changed(f.sub === 'mix'); return; }
      if (c && !c.disabled && f.fill_loc !== c.dataset.fillsys) { f.fill_loc = c.dataset.fillsys; f.fill_dist = []; body._flCb.changed(f.sub === 'mix'); }
    });
  }
}

// 14.0 daily mud losses: Active or Reserve mud loss → tank → kind of loss → volume → Confirm; taken from that tank.
function mountLossBox(el, fl, cb) {
  // q.vols: { tank key: volume lost (m³) } as typed for the system chosen.
  const q = fl.lossq || (fl.lossq = { sys: 'active', kind: null, vols: {} });
  if (!q.vols) q.vols = {};
  const ck = cb.getCheck(); const locs = (ck.tanks || ck.locations || []);
  const pits = locs.filter((l) => l.kind === 'pit' && l.status !== 'Out of service');
  const sysOfL = (l) => (l.system === 'reserve' ? 'reserve' : 'active');
  const n = (s) => pits.filter((l) => sysOfL(l) === s).length;
  const tot = (s) => (s === 'active' ? ck.totals.active_m3 : ck.totals.reserve_m3);
  const kinds = ((fl.options.types.loss || {}).subs || []).filter((k) => !(fl.options.from_hole || []).includes(k));
  if (!q.kind || !kinds.includes(q.kind)) q.kind = kinds[0] || null;
  const L = pits.filter((l) => sysOfL(l) === q.sys);
  const u = ul('volume'); const f = (x) => esc(dv(x, 'volume', 1) || '0');
  const sysName = q.sys === 'active' ? 'Active' : 'Reserve';
  const vOf = (k) => Number(q.vols[k]) || 0;
  const sum = () => L.reduce((a, l) => a + vOf(l.key), 0);
  const over = (l) => vOf(l.key) > 1e-9 && vOf(l.key) > Math.max(0, Number(l.closing_m3) || 0) + 1e-3;
  el.innerHTML = `<div class="xfer-box"><div class="fill-q">Daily mud losses <span class="muted small" style="font-weight:400">Choose ACTIVE or RESERVE, type the volume lost from each tank, then Confirm. Losses downhole come from the hole (Formation, cuttings…): add them with "+ Add loss" below.</span></div>
    <div class="fill-row">${sysCards('data-lqsys', q.sys, tot, n, (s) => (s === 'active' ? 'ACTIVE MUD LOSS' : 'RESERVE MUD LOSS'))}
      <label class="fill-other">Kind of loss<select data-lq="kind">${kinds.map((k) => `<option value="${esc(k)}" ${q.kind === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label></div>
    <div class="fill-tanks"><table class="compact"><thead><tr><th>Tank (${sysName} system)</th><th class="num">${uh('Volume now', 'volume')}</th><th class="num">${uh('Volume lost', 'volume')}</th><th class="num">${uh('After the loss', 'volume')}</th><th class="num">Capacity</th></tr></thead><tbody>
      ${L.map((l) => `<tr><td>${esc(l.name)}${l.code ? ` <span class="muted small">${esc(l.code)}</span>` : ''}</td><td class="num calc">${f(l.closing_m3)}</td>
        <td class="num"><span class="qty"><input data-lqv="${esc(l.key)}" type="number" step="any" min="0" value="${q.vols[l.key] ? esc(dn(q.vols[l.key], 'volume')) : ''}" placeholder="0" class="${over(l) ? 'bad' : ''}" title="Volume lost from ${esc(l.name)} (it holds ${f(Math.max(0, l.closing_m3))} ${esc(u)})"><span class="u">${esc(u)}</span></span></td>
        <td class="num calc ${over(l) ? 'over' : ''}" data-lqa="${esc(l.key)}">${f(l.closing_m3 - vOf(l.key))}</td><td class="num muted">${l.capacity_m3 > 0 ? f(l.capacity_m3) : '–'}</td></tr>`).join('') || `<tr><td colspan="5" class="muted">No ${sysName} tank in service on this report.</td></tr>`}</tbody></table>
      <div class="fl-dist-foot"><button class="btn sm" type="button" data-lqclear="1" title="Empty all the boxes">Clear</button><span class="fl-dist-sum" data-lqsum="1"></span><span class="spacer"></span><button class="btn primary" type="button" data-lqok="1">✔ Confirm loss</button></div></div></div>`;
  const problem = () => {
    const S = sum();
    if (!(S > 0)) return 'Type the volume lost from each tank.';
    const bad = L.filter(over);
    if (bad.length) return `${bad.map((l) => `${l.name} holds only ${dv(Math.max(0, l.closing_m3), 'volume', 2)} ${u}`).join('; ')}: a tank cannot go below empty.`;
    return null;
  };
  const refresh = () => {
    const S = sum(); const p = problem();
    for (const l of L) { const td = $(`[data-lqa="${l.key}"]`, el); const inp = $(`[data-lqv="${l.key}"]`, el); if (td) { td.textContent = dv(l.closing_m3 - vOf(l.key), 'volume', 1) || '0'; td.classList.toggle('over', over(l)); } if (inp) inp.classList.toggle('bad', over(l)); }
    $('[data-lqsum]', el).innerHTML = `${sysName} mud lost today: <b>${f(S)}</b> ${esc(u)} · ${sysName} mud <b>${f(tot(q.sys))}</b> → <b>${f(tot(q.sys) - S)}</b> ${esc(u)} ${p ? `<span class="${/^Type/.test(p) ? 'muted' : 'bad'}">· ${/^Type/.test(p) ? '' : '⚠ '}${esc(p)}</span>` : '<span class="ok">· ✓ ready to confirm</span>'}`;
  };
  $$('[data-lqsys]', el).forEach((b) => { b.onclick = () => { if (q.sys === b.dataset.lqsys) return; q.sys = b.dataset.lqsys; q.vols = {}; mountLossBox(el, fl, cb); }; });
  $('[data-lq="kind"]', el).onchange = (e) => { q.kind = e.target.value || null; };
  $$('[data-lqv]', el).forEach((inp) => { inp.oninput = () => { const v = cv(inp.value, 'volume'); if (v === null || Number.isNaN(v) || !(v > 0)) delete q.vols[inp.dataset.lqv]; else q.vols[inp.dataset.lqv] = v; refresh(); }; });
  $('[data-lqclear]', el).onclick = () => { q.vols = {}; mountLossBox(el, fl, cb); };
  $('[data-lqok]', el).onclick = () => {
    const p = problem(); if (p) { toast(p, true); return; }
    const dist = L.filter((l) => vOf(l.key) > 0).map((l) => ({ from_loc: l.key, volume_m3: vOf(l.key) }));
    const S = sum(); const first = L.find((l) => vOf(l.key) > 0);
    fl.tx.push({ tx_type: 'loss', sub_type: q.kind, from_loc: `sys:${q.sys}`, dist, volume_m3: S, fluid_id: null, fluid_label: (first && first.fluid_type) || null, unit_price: null, section_id: null, reference: null, remarks: null, entered_at: nowStamp() });
    toast(`Loss recorded: ${dv(S, 'volume', 2)} ${u} ${(q.kind || '').toLowerCase()} from ${dist.map((d) => (L.find((l) => l.key === d.from_loc) || {}).name).join(', ')} (${sysName} mud). Save the report to keep it.`);
    q.vols = {};
    cb.changed(true);
  };
  refresh();
}

// Build 93: empty the ACTIVE or the RESERVE system: choose the system and its tanks, then what happens to the mud: moved
// to other tanks, returned, or dumped. The program writes the lines (tank transfers, mud returned or a loss).
function mountEmptyBox(el, fl, cb) {
  if (!can('edit')) { el.innerHTML = '<div class="muted small">Nothing to show: the tanks emptied are listed under Entered today.</div>'; return; }
  const q = fl.emptyq || (fl.emptyq = { sys: 'active', off: {}, how: 'move', to: '', out: null });
  const ck = cb.getCheck(); const locs = ck.tanks || ck.locations || [];
  const pits = locs.filter((l) => l.kind === 'pit');
  const sysOfL = (l) => (l.system === 'reserve' ? 'reserve' : 'active');
  const u = ul('volume'); const f = (x) => esc(dv(x, 'volume', 1) || '0');
  const inSys = (s) => pits.filter((l) => sysOfL(l) === s && Number(l.closing_m3) > 1e-3);
  const L = inSys(q.sys); const pick = () => L.filter((l) => !q.off[l.key]);
  const other = q.sys === 'active' ? 'reserve' : 'active';
  const SN = { active: 'Active', reserve: 'Reserve' };
  // Tanks the mud can go to: in service, not emptied here, most room first (a tank with no capacity given takes any volume).
  const room = (l) => (l.capacity_m3 > 0 ? Math.max(0, l.capacity_m3 - Math.max(0, Number(l.closing_m3) || 0)) : Infinity);
  const targets = () => { const from = new Set(pick().map((l) => l.key)); return pits.filter((l) => !from.has(l.key) && l.status !== 'Out of service'); };
  const dest = () => { const T = targets(); const to = q.to || `sys:${other}`; return (to.startsWith('sys:') ? T.filter((l) => sysOfL(l) === to.slice(4)) : T.filter((l) => l.key === to)).filter((l) => room(l) > 1e-3).sort((a, b) => (room(b) === room(a) ? 0 : room(b) - room(a))); };
  const outs = (fl.options.types.transfer_out || {}).subs || [];
  if (!q.out || !outs.includes(q.out)) q.out = outs[0] || null;
  if (q.to && !q.to.startsWith('sys:') && !targets().some((l) => l.key === q.to)) q.to = '';
  const total = () => pick().reduce((a, l) => a + Number(l.closing_m3), 0);
  const tot = (s) => inSys(s).reduce((a, l) => a + Number(l.closing_m3), 0);
  const how = (k, t, s) => `<label class="em-how ${q.how === k ? 'on' : ''}"><input type="radio" name="emHow" value="${k}" ${q.how === k ? 'checked' : ''}><span><b>${t}</b><small>${s}</small></span></label>`;
  const to = q.to || `sys:${other}`;
  const T = targets(); const grp = (s) => { const xs = T.filter((l) => sysOfL(l) === s); return xs.length ? `<optgroup label="One tank of the ${SN[s]} system">${xs.map((l) => tankOpt(l, to)).join('')}</optgroup>` : ''; };
  el.innerHTML = `<div class="xfer-box"><div class="fill-q">1. Which system do you want to empty?</div>
    <div class="fill-row">${sysCards('data-emsys', q.sys, tot, (s) => inSys(s).length, (s) => (s === 'active' ? 'EMPTY ACTIVE' : 'EMPTY RESERVE'))}</div>
    <div class="fill-tanks"><table class="compact"><thead><tr><th>Empty</th><th>Tank (${SN[q.sys]} system)</th><th class="num">${uh('Volume now', 'volume')}</th></tr></thead><tbody>
      ${L.map((l) => `<tr><td><input type="checkbox" data-emt="${esc(l.key)}" ${q.off[l.key] ? '' : 'checked'} style="width:auto" aria-label="Empty ${esc(l.name)}"></td><td>${esc(l.name)}${l.code ? ` <span class="muted small">${esc(l.code)}</span>` : ''}</td><td class="num calc">${f(l.closing_m3)}</td></tr>`).join('') || `<tr><td colspan="3" class="muted">The ${SN[q.sys]} tanks are already empty.</td></tr>`}</tbody></table></div>
    <div class="fill-q" style="margin-top:12px">2. What happens to the mud?</div>
    <div class="em-hows">${how('move', 'Move to other tanks', 'booked as tank transfers')}${how('return', 'Return mud', 'mud plant, other rig or disposal')}${how('dump', 'Dump', 'booked as a loss (Dumped)')}</div>
    ${q.how === 'move' ? `<div class="xfer-row" style="margin-top:8px"><label>Move into<select id="emTo">${['reserve', 'active'].map((s) => `<option value="sys:${s}" ${to === `sys:${s}` ? 'selected' : ''}>${SN[s]} tanks with room, the emptiest first</option>`).join('')}${grp('reserve')}${grp('active')}</select></label></div>` : ''}
    ${q.how === 'return' ? `<div class="xfer-row" style="margin-top:8px"><label>Return to<select id="emOut">${outs.map((x) => `<option value="${esc(x)}" ${q.out === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label></div>` : ''}
    <div class="fl-dist-foot" style="margin-top:10px"><span id="emSum"></span><span class="spacer"></span><button class="btn primary" type="button" id="emOk">✔ Confirm and empty</button></div></div>`;
  const problem = () => {
    if (!L.length) return `The ${SN[q.sys]} tanks are already empty.`;
    if (!pick().length) return 'Tick at least one tank to empty.';
    if (q.how === 'move') { const r = dest().reduce((a, l) => a + room(l), 0); if (r + 1e-3 < total()) return `Not enough room: ${dv(r, 'volume', 1) || '0'} ${u} free for ${dv(total(), 'volume', 1)} ${u}. Choose other tanks, untick a tank, or return some of the mud first.`; }
    return null;
  };
  const p0 = problem();
  $('#emSum', el).innerHTML = p0 ? `<span class="bad">⚠ ${esc(p0)}</span>` : `<b>${f(total())}</b> ${esc(u)} out of ${pick().length} tank${pick().length > 1 ? 's' : ''} <span class="ok">· ✓ ready to confirm</span>`;
  $('#emOk', el).disabled = !!p0;
  const again = () => mountEmptyBox(el, fl, cb);
  $$('[data-emsys]', el).forEach((b) => { b.onclick = () => { if (q.sys === b.dataset.emsys) return; q.sys = b.dataset.emsys; q.off = {}; q.to = ''; again(); }; });
  $$('[data-emt]', el).forEach((x) => { x.onchange = () => { if (x.checked) delete q.off[x.dataset.emt]; else q.off[x.dataset.emt] = true; again(); }; });
  $$('[name="emHow"]', el).forEach((x) => { x.onchange = () => { q.how = x.value; again(); }; });
  if ($('#emTo', el)) $('#emTo', el).onchange = (e) => { q.to = e.target.value; again(); };
  if ($('#emOut', el)) $('#emOut', el).onchange = (e) => { q.out = e.target.value; };
  $('#emOk', el).onclick = async () => {
    const bad = problem(); if (bad) { toast(bad, true); return; }
    $('#emOk', el).disabled = true;
    const src = pick(); const v0 = total(); const note = `${SN[q.sys]} system emptied`;
    const base = (l) => ({ fluid_id: null, fluid_label: l.fluid_type || null, unit_price: null, section_id: null, reference: null, remarks: note, entered_at: nowStamp() });
    // last: tank → the entry (line or part of the loss) that takes a small rest of that tank.
    const last = new Map(); let loss = null; const added = [];
    if (q.how === 'move') {
      const D = dest().map((l) => ({ key: l.key, left: room(l) }));
      for (const l of src) {
        let v = Number(l.closing_m3);
        for (const d of D) { if (v <= 1e-9) break; const x = Math.min(v, d.left); if (x <= 1e-9) continue; const t = { tx_type: 'transfer', sub_type: null, from_loc: l.key, to_loc: d.key, volume_m3: x, ...base(l) }; added.push(t); last.set(l.key, t); d.left -= x; v -= x; }
      }
    } else if (q.how === 'return') {
      for (const l of src) { const t = { tx_type: 'transfer_out', sub_type: q.out, from_loc: l.key, to_loc: null, volume_m3: Number(l.closing_m3), ...base(l) }; added.push(t); last.set(l.key, t); }
    } else {
      loss = { tx_type: 'loss', sub_type: 'Dumped', from_loc: `sys:${q.sys}`, dist: src.map((l) => ({ from_loc: l.key, volume_m3: Number(l.closing_m3) })), volume_m3: v0, ...base(src[0]) };
      added.push(loss); loss.dist.forEach((d) => last.set(d.from_loc, d));
    }
    fl.tx.push(...added);
    // The mud for the hole is shared over the tanks by what they hold, so emptying some of them would change that share
    // (and the volumes confirmed here). Then the share worked out before is kept, as volumes given for each tank.
    const T0 = ck.totals; const parts = String(T0.fill_loc || '').startsWith('sys:') && T0.fill_auto && !ck.conv_day ? T0.fill_parts || [] : [];
    const closeOf = (c, k) => { const l = (c.tanks || c.locations).find((x) => x.key === k); return l ? Number(l.closing_m3) || 0 : 0; };
    const wrong = (c) => src.some((l) => Math.abs(closeOf(c, l.key)) > 1e-4)
      || added.some((t) => { const l = t.tx_type === 'transfer' && (c.tanks || c.locations).find((x) => x.key === t.to_loc); return l && l.capacity_m3 > 0 && l.closing_m3 > l.capacity_m3 + 1e-3; });
    let c1 = await cb.checkNow();
    if (parts.length && wrong(c1)) { fl.fill_loc = T0.fill_loc; fl.fill_dist = parts.map((x) => ({ loc: x.key, volume_m3: Math.abs(x.volume_m3) })); c1 = await cb.checkNow(); }
    // Anything left (for example on the day of a mud conversion): corrected until each tank closes empty.
    for (let n = 0; n < 15 && src.some((l) => Math.abs(closeOf(c1, l.key)) > 1e-4); n++) {
      for (const [k, t] of last) { const r = closeOf(c1, k); if (Math.abs(r) > 1e-5 && t.volume_m3 + r > 0) t.volume_m3 += r; }
      if (loss) loss.volume_m3 = loss.dist.reduce((a, d) => a + d.volume_m3, 0);
      c1 = await cb.checkNow();
    }
    const out = added.reduce((a, t) => a + t.volume_m3, 0);
    fl.emptyq = null;
    toast(`${src.length} ${SN[q.sys]} tank${src.length > 1 ? 's' : ''} emptied: ${dv(out, 'volume', 1)} ${u} ${q.how === 'move' ? 'moved to other tanks' : q.how === 'return' ? 'returned' : 'dumped'}.${Math.abs(out - v0) > 0.05 ? ' The mud for the hole now comes from the other tanks of the system.' : ''} Save the report to keep it.`);
    cb.changed(true);
  };
}

// 14.0 tank transfers: Active / Reserve system of each tank on this report, and the direction of a transfer.
const xferSys = (l) => (!l ? '' : l.kind === 'hole' ? 'Hole' : l.system === 'reserve' ? 'Reserve' : 'Active');
const xferDir = (locs, f, t) => {
  const a = locs.find((l) => l.key === f); const b = locs.find((l) => l.key === t);
  if (!a || !b || f === t) return '';
  return `<span class="xdir ${xferSys(a).toLowerCase()}">${xferSys(a)}</span> → <span class="xdir ${xferSys(b).toLowerCase()}">${xferSys(b)}</span>`;
};
// Closing of both tanks of a transfer line at the end of the day (all lines counted), with a mark when out of range.
const xferAfter = (locs, f, t) => {
  const one = (k) => { const l = locs.find((x) => x.key === k); if (!l) return ''; const c = Number(l.closing_m3) || 0;
    const n = (x) => Number(String(dv(x, 'volume', 1) || '0').replace(/,/g, ''));
    const bad = n(c) < 0 ? 'below empty' : l.capacity_m3 > 0 && n(c) > n(l.capacity_m3) ? 'over capacity' : '';
    return `<span class="${bad ? 'bad' : ''}" title="${esc(bad || '')}">${esc(l.name)} ${esc(dv(c, 'volume', 1) || '0')}${l.capacity_m3 > 0 ? ` / ${esc(dv(l.capacity_m3, 'volume', 1))}` : ''}</span>`; };
  return [one(f), one(t)].filter(Boolean).join(' · ');
};
const xferSum = (D) => {
  if (!D) return '';
  const it = [['active_active', 'Active → Active'], ['active_reserve', 'Active → Reserve'], ['reserve_active', 'Reserve → Active'], ['reserve_reserve', 'Reserve → Reserve']];
  return `Transferred today: ${it.map(([k, l]) => `<span class="${D[k] > 1e-9 ? '' : 'muted'}">${l} <b>${esc(dv(D[k] || 0, 'volume', 1) || '0')}</b></span>`).join(' · ')} ${esc(ul('volume'))}`;
};
// A transfer to add: tanks chosen and different, a volume, and both tanks staying between empty and full.
const xferProblems = (locs, q) => {
  const a = locs.find((l) => l.key === q.from); const b = locs.find((l) => l.key === q.to); const v = Number(q.vol);
  const out = [];
  if (!a) out.push('Choose the tank to transfer from.');
  if (!b) out.push('Choose the tank to transfer to.');
  if (a && b && a.key === b.key) out.push('From and to are the same tank.');
  if (!(v > 0)) out.push('Enter the volume to transfer.');
  if (a && v > 0 && v > (Number(a.closing_m3) || 0) + 1e-3) out.push(`${a.name} holds only ${dv(Math.max(0, a.closing_m3), 'volume', 2)} ${ul('volume')}.`);
  return out;
};
// The receiving tank short of room: allowed (the mud taken from it for the hole, or moved on, may make room before the
// end of the day), but the closing must be within its capacity when the report is validated.
const xferWarn = (locs, q) => {
  const b = locs.find((l) => l.key === q.to); const v = Number(q.vol);
  if (b && v > 0 && b.capacity_m3 > 0 && (Number(b.closing_m3) || 0) + v > b.capacity_m3 + 1e-3) return `${b.name} would hold ${dv(b.closing_m3 + v, 'volume', 1)} of its ${dv(b.capacity_m3, 'volume', 1)} ${ul('volume')}: take mud out of it (hole fill or another transfer) so it closes within its capacity.`;
  return null;
};
const xferPreview = (locs, q) => {
  const a = locs.find((l) => l.key === q.from); const b = locs.find((l) => l.key === q.to); const v = Number(q.vol) || 0;
  if (!a && !b) return '<span class="muted">Choose the tank to transfer from and the tank to transfer to.</span>';
  const u = ul('volume'); const f = (x) => esc(dv(x, 'volume', 1) || '0');
  const bad = xferProblems(locs, q).filter((m) => !/^Choose|^Enter/.test(m));
  return `${a && b && a.key !== b.key ? `<span class="xdir-big">${xferDir(locs, a.key, b.key)}</span>` : ''}
    ${a ? `<span>${esc(a.name)}: <b>${f(a.closing_m3)}</b> → <b>${f(a.closing_m3 - v)}</b> ${esc(u)}</span>` : ''}
    ${b ? `<span>${esc(b.name)}: <b>${f(b.closing_m3)}</b> → <b>${f(b.closing_m3 + v)}</b>${b.capacity_m3 > 0 ? ` of ${f(b.capacity_m3)}` : ''} ${esc(u)}</span>` : ''}
    ${bad.length ? `<span class="bad">⚠ ${esc(bad.join(' '))}</span>` : v > 0 && a && b && a.key !== b.key ? `${xferWarn(locs, q) ? `<span class="warn">⚠ ${esc(xferWarn(locs, q))}</span>` : ''}<span class="ok">✓ ready to add${a && Math.abs((Number(a.closing_m3) || 0) - v) < 1e-6 ? ` · ${esc(a.name)} will be empty` : ''}</span>` : ''}`;
};
function xferBox(fl, pits) {
  const q = fl.xfer || (fl.xfer = { from: null, to: null, vol: null });
  const u = ul('volume');
  const opt = (l, cur) => `<option value="${esc(l.key)}" ${cur === l.key ? 'selected' : ''}>${esc(l.name)}${l.code ? ` · ${esc(l.code)}` : ''} — ${esc(dv(l.closing_m3, 'volume', 1) || '0')}${l.capacity_m3 > 0 ? ` of ${esc(dv(l.capacity_m3, 'volume', 1))}` : ''} ${esc(u)}</option>`;
  const grp = (cur) => ['active', 'reserve'].map((s) => { const xs = pits.filter((l) => l.status !== 'Out of service' && (l.system === 'reserve' ? 'reserve' : 'active') === s); return xs.length ? `<optgroup label="${s === 'active' ? 'Active system' : 'Reserve system'}">${xs.map((l) => opt(l, cur)).join('')}</optgroup>` : ''; }).join('');
  return `<div class="xfer-box"><div class="fill-q">Transfer between tanks <span class="muted small" style="font-weight:400">Active → Active, Active → Reserve, Reserve → Active, Reserve → Reserve. Volumes shown are the closing of today.</span></div>
    <div class="xfer-row"><label>From<select id="xfFrom"><option value="">Tank…</option>${grp(q.from)}</select></label><span class="xfer-arrow">→</span>
      <label>To<select id="xfTo"><option value="">Tank…</option>${grp(q.to)}</select></label>
      <label>Volume<span class="qty"><input id="xfVol" type="number" step="any" min="0" value="${q.vol === null || q.vol === undefined ? '' : esc(dn(q.vol, 'volume'))}" placeholder="0"><span class="u">${esc(u)}</span></span></label>
      <button class="btn sm" type="button" id="xfAll" title="Empty the tank: its whole volume (closing of today)">All of it (empty the tank)</button><button class="btn primary" type="button" id="xfAdd">⇄ Add transfer</button></div>
    <div class="xfer-prev" id="xfPrev"></div><div class="xfer-sum small" id="xfSum"></div></div>`;
}

// 14.0: the mud the well takes today and the system it comes from (Build 92). The program shares it over the tanks of
// that system; no tank is typed. A report saved before with the volume of each tank keeps it, until the user lets the
// program share it. The part of a mix that goes into the hole is put in under Mixing (+ Hole).
function fillPanel(fl, c, pits) {
  const t = c.totals; const ro = !can('edit');
  const V = (v) => `${dv(v, 'volume', 1) || '0'} ${ul('volume')}`;
  const cur = t.fill_loc || fl.fill_loc || '';
  const sys = cur.startsWith('sys:') ? cur.slice(4) : null;
  const inSys = (s) => pits.filter((l) => l.system === s && l.status !== 'Out of service');
  const name = (k) => (k === 'active' ? 'Active system' : 'Reserve system');
  const fill = t.hole_fill_m3 || 0; const mag = Math.abs(fill); const back = fill < 0;
  const none = !(Number(String(dv(mag, 'volume', 2) || '0').replace(/,/g, '')) > 0);
  const card = (s) => { const n = inSys(s).length; const on = sys === s;
    return `<button type="button" class="fill-card ${s} ${on ? 'on' : ''}" data-fillsys="sys:${s}" ${ro || !n ? 'disabled' : ''} title="${n ? `${back ? 'Put the mud from the hole back into' : 'Take the mud for the hole from'} the ${name(s)}` : `No tank of the ${name(s)} on this report`}">
      <span class="fc-k">${on ? '✔ ' : ''}${esc(name(s).toUpperCase())}</span><span class="fc-v">${esc(V(s === 'active' ? t.active_m3 : t.reserve_m3))}</span><span class="fc-s">at the end of the day</span></button>`; };
  const pit = !sys && pits.find((l) => l.key === cur);
  const untaken = Math.abs(t.hole_untaken_m3 || 0) > Math.max(1e-6, t.fill_tol_m3 || 0);
  let note;
  if (none) note = '<span class="ok">✓ Nothing to take today: the well is full.</span>';
  else if (t.fill_short_m3 > 0) note = `<span class="warn">⚠ The ${name(sys)} is ${esc(V(t.fill_short_m3))} short: choose the other system, or put more mud into its tanks.</span>`;
  else if (sys && untaken) note = `<span class="warn">⚠ The volumes typed before for each tank do not add up to ${esc(V(mag))}.</span>${ro ? '' : ' <button class="btn sm primary" type="button" data-fillauto="1">Share it over the tanks for me</button>'}`;
  else if (sys) note = `<span class="ok">✓ ${esc(V(mag))} ${back ? 'put back into' : 'taken from'} the ${name(sys)}.</span> <span class="muted">${t.fill_by_program ? 'The program shares it over the tanks; nothing to type.' : 'Shared as typed before for each tank.'}</span>`;
  else if (pit) note = `<span class="${pit.closing_m3 < -1e-3 ? 'warn' : 'ok'}">${pit.closing_m3 < -1e-3 ? '⚠' : '✓'} All ${esc(V(mag))} ${back ? 'put back into' : 'taken from'} one tank, ${esc(pit.name)}${pit.closing_m3 < -1e-3 ? ', which does not hold that much' : ''}.</span> <span class="muted">Click a system to share it over all its tanks.</span>`;
  else note = '<span class="warn">⚠ Choose the system it is taken from.</span>';
  return `<div class="fill-src"><div class="fill-q">${none ? 'The well takes no mud today' : back ? `The well gives back <b>${esc(V(mag))}</b> today. Put it back into:` : `The well takes <b>${esc(V(mag))}</b> today (new hole and hole losses). Take it from:`}</div>
    <div class="fill-row">${card('active')}${card('reserve')}</div>
    <div class="fill-note">${note}</div>
    ${none || back ? '' : `<div class="fill-note muted small">Mud mixed today for the hole: put it in under Mixing with + Hole. It is used first, the rest comes from the ${sys ? name(sys) : 'system chosen'}.${ro ? '' : ' <button class="btn sm" type="button" data-gomixing="1">Open Mixing</button>'}</div>`}</div>`;
}

// Calculated cells, figures and tables of 14.0 without redrawing the inputs.
function fluidsRefresh(body, fl, c) {
  if (!$('#flKpis', body)) return;
  const vol = (v, d = 2) => (v === null || v === undefined ? '' : dv(v, 'volume', d));
  const sg = (v, d = 2) => (v === null || v === undefined || Math.abs(v) < 5e-7 ? '' : `${v > 0 ? '+' : '−'}${dv(Math.abs(v), 'volume', d)}`);
  const t = c.totals;
  const G = t.loss_groups;
  $('#flKpis', body).innerHTML = `
    <div class="kpi"><div class="k">Active pit volume</div><div class="v">${esc(vol(t.active_m3, 1) || '0')} <small>${esc(ul('volume'))}</small></div><div class="s">Active and Suction pits, without the hole</div></div>
    <div class="kpi"><div class="k">Circulating volume</div><div class="v">${esc(vol(t.circulating_m3, 1) || '0')} <small>${esc(ul('volume'))}</small></div><div class="s">active pits ${esc(vol(t.active_m3, 1) || '0')} · hole ${esc(vol(t.hole_m3, 1) || '0')}</div></div>
    <div class="kpi"><div class="k">Reserve and storage</div><div class="v">${esc(vol(t.reserve_m3, 1) || '0')} <small>${esc(ul('volume'))}</small></div><div class="s">other pits</div></div>
    <div class="kpi"><div class="k">Total on location</div><div class="v">${esc(vol(t.closing_m3, 1) || '0')} <small>${esc(ul('volume'))}</small></div><div class="s">${esc(sg(t.closing_m3 - t.opening_m3, 1) || '±0')} today</div></div>
    <div class="kpi"><div class="k">Losses today</div><div class="v ${t.loss_m3 > 0 ? 'bad' : ''}">${esc(vol(t.loss_m3, 1) || '0')} <small>${esc(ul('volume'))}</small></div><div class="s">downhole ${esc(vol(G.downhole, 1) || '0')} · solids control ${esc(vol(G.sce, 1) || '0')} · surface ${esc(vol(G.surface + G.dumped, 1) || '0')}</div></div>
    <div class="kpi"><div class="k">Whole mud received</div><div class="v">${esc(vol(t.whole_mud_m3, 1) || '0')} <small>${esc(ul('volume'))}</small></div><div class="s">cost ${esc(flMoney(t.fluid_cost))} · backload ${esc(vol(t.backload_m3, 1) || '0')}</div></div>`;
  const h = c.hole;
  const hk = (k, label, v, s = '') => `<div class="kpi"><div class="k">${esc(label)}</div><div class="v" data-h="${k}">${esc(vol(v, 1) || '0')} <small>${esc(ul('volume'))}</small></div><div class="s">${s}</div></div>`;
  const locs = c.tanks || c.locations; const pits = locs.filter((l) => l.kind === 'pit');
  const holeEl = $('#flHole', body);
  const holeHtml = t.hole_auto
    ? `<div class="pump-kpis fl-hole">${hk('capacity', 'Hole capacity', h.capacity_m3, `cased ${esc(vol(h.cased_m3, 1))} · open ${esc(vol(h.open_m3, 1))}${h.washout_m3 > 1e-9 ? ` (washout ${esc(vol(h.washout_m3, 1))})` : ''}${h.open_from_bit ? ' · open hole at the bit size' : ''}`)}
        ${hk('displacement', 'Pipe displacement', h.displacement_m3, h.string_out ? 'out of the hole (5.0)' : h.string_name ? esc(h.string_name) : 'no drill string')}${hk('annular', 'Annular volume', h.annular_m3)}${hk('pipe', 'Drill string capacity', h.pipe_capacity_m3)}${hk('below', h.string_out ? 'Mud in the hole (no string)' : 'Below the bit', h.below_bit_m3)}
        <div class="kpi hl"><div class="k">Hole volume</div><div class="v" id="flHoleV">${esc(vol(h.hole_m3, 1))} <small>${esc(ul('volume'))}</small></div><div class="s">MD ${esc(dv(h.md_m, 'depth', 0))} · ${h.string_out ? 'string out of the hole' : `bit ${esc(dv(h.bit_depth_m, 'depth', 0))} ${esc(ul('depth'))}`} · ${esc(sg(t.hole_fill_m3, 1) || '±0')} today</div></div></div>
      ${fillPanel(fl, c, pits)}`
    : `<div class="notice">Hole volume not calculated: ${esc(h ? h.reason : 'no well geometry')}. Until then the hole is kept from its own movements (transfers to and from the hole, losses).</div>`;
  holeEl.innerHTML = holeHtml;
  const hs = $('#flHoleSum', body);
  if (hs) {
    const q = t.hole_fill_m3 || 0; const some = Math.abs(q) > 5e-4; const src = String(t.fill_loc || '');
    const from = src === 'sys:active' ? 'the Active system' : src === 'sys:reserve' ? 'the Reserve system' : (locs.find((l) => l.key === src) || {}).name || 'a system not chosen yet';
    hs.textContent = !t.hole_auto ? 'hole volume not calculated' : !some ? `the well takes no mud today · hole volume ${vol(t.hole_m3, 1)} ${ul('volume')}` : `the well ${q > 0 ? 'takes' : 'gives back'} ${vol(Math.abs(q), 1)} ${ul('volume')} ${q > 0 ? 'from' : 'into'} ${from}`;
  }
  const kq = $('#flKpiSum', body); if (kq) kq.textContent = `circulating ${vol(t.circulating_m3, 1) || '0'} · total on location ${vol(t.closing_m3, 1) || '0'} ${ul('volume')}`;
  const tv = $('#flTreatV', body); if (tv) tv.textContent = `${vol(t.product_m3 + t.weight_m3, 2) || '0'} ${ul('volume')} today`;
  // Fluids other than mud: over depth intervals of the hole (3.1) and cement behind casing (2.0).
  const oth = $('#flOther', body);
  if (oth) oth.innerHTML = otherFluidsTable(c);
  // Volume balance: the chip always, the detail once asked for.
  const B = c.balance;
  const chip = $('#flBalChip', body);
  const BP = B ? balancePanel(B, c, body._balIssues ? body._balIssues() : []) : null;
  if (chip && BP) chip.innerHTML = !BP.n ? '<span class="bal-chip ok" title="Show the volume balance">✓ Balanced · no discrepancy</span>' : `<span class="bal-chip bad" title="Show what to correct">⚠ ${BP.n} thing${BP.n === 1 ? '' : 's'} to correct · show</span>`;
  const bt = $('#flBalToday', body); if (bt) bt.innerHTML = balanceToday(c);
  const bp = $('#flBal', body);
  if (bp && BP && fl.showBal) { bp.innerHTML = BP.html; $$('[data-bact]', bp).forEach((x) => { x.onclick = () => balAct(body, fl, BP.acts[Number(x.dataset.bact)]); }); }
  const ba = $('#flBalAll', body); if (ba) ba.onclick = () => balFixAll(body, fl);
  const bc = $('#flBalClose', body); if (bc) bc.onclick = () => { fl.showBal = false; bp.innerHTML = ''; };
  const cost = new Map();
  c.rows.forEach((r, i) => { const k = r.ui_ix ?? i; const v = r.cost ?? r.value ?? null; if (v !== null) cost.set(k, (cost.get(k) || 0) + v); else if (!cost.has(k)) cost.set(k, null); });
  for (const [k, v] of cost) { const td = $(`[data-fc="${k}"]`, body); if (td) td.textContent = v === null ? '' : flMoney(v); }
  // A loss from the Active or the Reserve system: how it is shared over the tanks.
  $$('[data-fsys]', body).forEach((el) => {
    const g = Array.isArray((fl.tx[Number(el.dataset.fsys)] || {}).dist) ? null : Object.values(c.sys_losses || {}).find((x) => x.ui_ix === Number(el.dataset.fsys));
    el.textContent = g ? `taken from ${g.parts.map((p) => `${(locs.find((l) => l.key === p.key) || {}).name || p.key} ${vol(p.volume_m3, 2)}`).join(', ')} ${ul('volume')} (by tank volume)` : '';
  });
  // Transfers: direction and the closing of both tanks; the summary by direction.
  $$('[data-fdir]', body).forEach((el) => { const t = fl.tx[Number(el.dataset.fdir)]; if (t) el.innerHTML = xferDir(locs, t.from_loc, t.to_loc); });
  $$('[data-fxa]', body).forEach((el) => { const t = fl.tx[Number(el.dataset.fxa)]; if (t) el.innerHTML = xferAfter(locs, t.from_loc, t.to_loc); });
  const xs = $('#xfSum', body); if (xs) xs.innerHTML = xferSum(t.transfer_dir);
  if (fl.xfer && $('#xfPrev', body)) $('#xfPrev', body).innerHTML = xferPreview(locs, fl.xfer);
  // Closing of each tank a loss is taken from, after the check.
  $$('[data-ldc]', body).forEach((el) => { const l = locs.find((x) => x.key === el.dataset.ldc); el.textContent = l ? vol(l.closing_m3) : ''; });
  for (const l of locs) {
    const tr = $(`#flLoc tr[data-lk="${CSS.escape(l.key)}"]`, body);
    if (!tr) continue;
    const set = (k, v) => { const td = $(`[data-c="${k}"]`, tr); if (td) td.textContent = v; };
    set('opening', vol(l.opening_m3)); set('base_fluid', sg(l.base_fluid + l.built)); set('water', sg(l.water)); set('product', sg(l.product)); set('weight', sg(l.weight)); set('mixed', sg(l.mixed));
    set('whole_mud', sg(l.whole_mud)); set('transfers', sg(l.transfer_in - l.transfer_out_int + l.fill)); set('sent_out', sg(-l.sent_out)); set('loss', sg(-l.loss)); set('adj', sg(l.adj));
    set('closing', vol(l.closing_m3)); set('fill', l.fill_pct === null ? '' : `${l.fill_pct.toFixed(0)} %`);
    const ftd = $('[data-c="fill"]', tr); if (ftd) ftd.title = l.capacity_m3 > 0 ? `${vol(l.closing_m3)} of ${vol(l.capacity_m3)} ${ul('volume')}` : '';
    set('diff', l.diff_m3 === null ? '' : (sg(l.diff_m3) || '0'));
    tr.classList.toggle('neg', l.closing_m3 < -1e-3);
    tr.classList.toggle('low', l.capacity_m3 > 0 && l.closing_m3 > l.capacity_m3 + 1e-3);
    const bk = $('[data-fbook]', tr); if (bk) bk.classList.toggle('hidden', l.diff_m3 === null || Math.abs(l.diff_m3) <= 0.0005);
  }
  const foot = (label, f) => { const xs = locs.filter(f); const s = (k) => xs.reduce((a, l) => a + (Number(l[k]) || 0), 0); return `<tr><td><b>${esc(label)}</b></td><td></td><td class="num">${esc(vol(xs.filter((l) => l.kind === 'pit').reduce((a, l) => a + (Number(l.capacity_m3) || 0), 0)))}</td><td class="num">${esc(vol(s('opening_m3')))}</td><td colspan="10"></td><td class="num close"><b>${esc(vol(s('closing_m3')))}</b></td><td colspan="4"></td></tr>`; };
  const bb = $('#flBookBar', body); if (bb) { const off = measuredOff(c); bb.classList.toggle('hidden', !off.length); $('#flBookTxt', bb).textContent = off.length ? `${off.length} tank${off.length > 1 ? 's' : ''} measured ${bv(off.reduce((a, l) => a + l.diff_m3, 0), true)} ${ul('volume')} from the calculated volume. Booking makes the closing equal to what was measured.` : ''; }
  const ft = $('#flLocFoot', body);
  if (ft) ft.innerHTML = foot('Circulating (active pits + hole)', (l) => l.system !== 'reserve') + foot('Reserve and storage', (l) => l.system === 'reserve') + foot('Total on location', () => true);
  $('#flStock', body).innerHTML = fluidStockTable(c);
  // Tank schematic: volumes now, the concentrations once the mass balance is worked out again (debounced).
  const tk = $('#flTanks', body);
  if (tk) {
    tankSchematic(tk, c, fl.concData || null, fl.concErr || null);
    const cb = body._flCb;
    if (cb && cb.conc) {
      clearTimeout(body._tkTmr);
      body._tkTmr = setTimeout(async () => {
        try { fl.concData = await cb.conc(); fl.concErr = null; } catch (e) { fl.concData = null; fl.concErr = e.message; }
        const el2 = $('#flTanks', body); if (el2) tankSchematic(el2, fl.check || c, fl.concData, fl.concErr);
      }, 400);
    }
  }
  $('#flFluid', body).innerHTML = fluidSummary(c);
  equalPanel(body, fl, c);
}
// Equalized tanks (14.0): two or more pits of one system handled as one tank under a new name (src/stage2/equalize.js).
// The change holds from this report on; unequalizing gives the pits their own names back.
function equalPanel(body, fl, c) {
  const el = $('#flEq', body); if (!el) return;
  const cb = body._flCb; const ro = !can('edit');
  const vol = (v, d = 1) => (v === null || v === undefined ? '' : dv(v, 'volume', d));
  const E = c.equal || { before: [], after: [] };
  const tanks = c.tanks || c.locations;
  const now = E.after.map((g) => ({ g, t: tanks.find((x) => x.equal_id === g.id) }));
  const newIds = new Set((fl.equal.add || []).map((g) => g.id));
  const gone = E.before.filter((g) => !E.after.some((x) => x.id === g.id));
  const pitName = (k) => ((c.locations.find((l) => l.key === String(k)) || {}).name || k);
  const members = (g, t) => (t ? t.members : g.keys.map((k) => ({ name: pitName(k), capacity_m3: null })));
  el.innerHTML = `<div class="checks"><table class="data compact inv-stock" id="flEqT"><thead><tr><th>Equalized tank</th><th>Tanks</th><th>System</th><th class="num">${uh('Capacity', 'volume')}</th><th class="num">${uh('Volume', 'volume')}</th><th>Since</th><th></th></tr></thead><tbody>
    ${now.map(({ g, t }) => `<tr><td><b>${esc(g.name)}</b></td><td>${esc(members(g, t).map((m) => `${m.name}${m.capacity_m3 ? ` (${vol(m.capacity_m3)})` : ''}`).join(' + '))}</td>
      <td>${t ? (t.system === 'reserve' ? 'Reserve' : 'Active') : ''}</td><td class="num">${esc(t ? vol(t.capacity_m3) : '')}</td><td class="num close"><b>${esc(t ? vol(t.closing_m3, 2) : '')}</b></td>
      <td>${newIds.has(g.id) ? '<span class="tag">this report</span>' : '<span class="muted small">an earlier report</span>'}</td>
      <td>${ro ? '' : `<button class="btn sm" data-uneq="${esc(g.id)}" type="button" title="The tanks come back under their own names, each with its share of the volume">Unequalize</button>`}</td></tr>`).join('')
      || (gone.length ? '' : '<tr><td colspan="7" class="empty">No equalized tanks on this report.</td></tr>')}
    ${gone.map((g) => `<tr class="muted"><td><s>${esc(g.name)}</s></td><td colspan="5">Unequalized on this report: ${esc(g.pits.map(pitName).join(', '))} back under their own names</td><td>${ro ? '' : `<button class="btn sm" data-reeq="${esc(g.id)}" type="button">Keep equalized</button>`}</td></tr>`).join('')}</tbody></table></div>
    ${ro ? '' : '<div class="toolbar" style="margin-top:8px"><button class="btn sm primary" id="flEqAdd" type="button">+ Equalize tanks</button><span class="muted small">Tanks opened to each other (equalizer line) are handled as one tank: its volume and capacity are those of its tanks added up; at the end of each day the tanks hold the same mud at the same level.</span></div>'}`;
  if (ro || !cb) return;
  $$('[data-uneq]', el).forEach((b) => { b.onclick = () => {
    const id = b.dataset.uneq; const g = E.after.find((x) => x.id === id);
    if (!window.confirm(`Unequalize ${g ? g.name : 'this tank'}?\n\nFrom this report on its tanks come back under their own names, each with its share of the volume.`)) return;
    if (newIds.has(id)) fl.equal.add = fl.equal.add.filter((x) => x.id !== id); else if (!fl.equal.remove.includes(id)) fl.equal.remove.push(id);
    cb.changed(true);
  }; });
  $$('[data-reeq]', el).forEach((b) => { b.onclick = () => { fl.equal.remove = fl.equal.remove.filter((x) => x !== b.dataset.reeq); cb.changed(true); }; });
  const add = $('#flEqAdd', el);
  if (add) add.onclick = () => {
    const inGrp = new Set(E.after.flatMap((g) => g.keys));
    const free = c.locations.filter((l) => l.kind === 'pit' && !inGrp.has(l.key));
    const row = (l) => `<label class="check-line"><input type="checkbox" data-eqp="${esc(l.key)}" data-sys="${l.system === 'reserve' ? 'reserve' : 'active'}" ${l.status === 'Out of service' ? 'disabled' : ''}><span><b>${esc(l.name)}</b> <span class="muted small">${esc(l.code || '')} · ${esc(l.pit_type || '')} · ${esc(vol(l.closing_m3, 2) || '0')} of ${esc(vol(l.capacity_m3) || '?')} ${esc(ul('volume'))}${l.status === 'Out of service' ? ' · out of service' : ''}</span></span></label>`;
    const grp = (label, xs) => (xs.length ? `<h4 style="margin:10px 0 4px">${esc(label)}</h4>${xs.map(row).join('')}` : '');
    openModal({ title: 'Equalize tanks', body: `<p class="muted small">Choose two or more tanks of the same system and give the equalized tank its name. From this report on they are one tank with the volume and capacity of all of them; unequalize to have them back under their own names.</p>
      <div class="field"><label>Name of the equalized tank</label><input id="eqName" placeholder="for example Tank-2A/2B"></div>
      ${grp('Active system', free.filter((l) => l.system !== 'reserve'))}${grp('Reserve system', free.filter((l) => l.system === 'reserve'))}
      ${free.length < 2 ? '<div class="notice">Not enough tanks that are not already equalized.</div>' : ''}<div id="eqMsg" class="small" style="color:var(--danger);margin-top:8px"></div>`,
    buttons: [{ label: 'Cancel' }, 'spacer', { label: 'Equalize', cls: 'primary', onClick: (m) => {
      const ch = $$('[data-eqp]:checked', m.body);
      const name = $('#eqName', m.body).value.trim();
      const msg = (t) => { $('#eqMsg', m.body).textContent = t; return false; };
      if (ch.length < 2) return msg('Choose at least two tanks.');
      if (new Set(ch.map((x) => x.dataset.sys)).size > 1) return msg('The tanks must all be in the same system (Active or Reserve).');
      if (!name) return msg('Give the equalized tank a name.');
      fl.equal.add.push({ id: `e${Date.now().toString(36)}`, name, pits: ch.map((x) => Number(x.dataset.eqp)) });
      cb.changed(true);
      return true;
    } }],
    onOpen: (m) => {
      const nm = $('#eqName', m.body);
      const upd = () => { if (nm.dataset.typed) return; nm.value = $$('[data-eqp]:checked', m.body).map((x) => (free.find((l) => l.key === x.dataset.eqp) || {}).name).join(' + '); };
      $$('[data-eqp]', m.body).forEach((x) => { x.onchange = upd; });
      nm.oninput = () => { nm.dataset.typed = nm.value ? '1' : ''; };
    } });
  };
}
// Volumes of the balance: always with 2 decimals at least, so a difference is never hidden by the rounding of the well's
// volume decimals. sign: with + or −.
const bv = (m3, sign = false) => { const x = Units.fromCanonical(Number(m3) || 0, 'volume', uu('volume')); const d = Math.max(2, decOf('volume') ?? 2); const s = fixedNum(Math.abs(x), d); const z = !Number(s.replace(/,/g, '')); return `${z ? '' : x < 0 ? '−' : sign ? '+' : ''}${s}`; };
const bzero = (m3) => !Number(bv(m3).replace(/[,−]/g, ''));
// Tanks measured (strapped) whose volume differs from the calculated one.
const measuredOff = (c) => (c.tanks || c.locations || []).filter((l) => l.diff_m3 !== null && l.diff_m3 !== undefined && !l.calculated && Math.abs(l.diff_m3) > 0.0005);
// Book the measured volume of tanks: one correction per tank (the one booked before is changed, not doubled), worked out
// until each closing equals what was measured. The mud for the hole and the system losses are shared by what the tanks
// hold, so a correction would change that share: the share of the hole is kept, the rest is corrected again.
async function bookMeasured(fl, cb, keys) {
  if (!keys.length) return;
  const c0 = cb.getCheck(); const T0 = c0.totals;
  if (String(T0.fill_loc || '').startsWith('sys:') && T0.fill_auto && !c0.conv_day && (T0.fill_parts || []).length && !(T0.fill_short_m3 > 0)) { fl.fill_loc = T0.fill_loc; fl.fill_dist = T0.fill_parts.map((x) => ({ loc: x.key, volume_m3: Math.abs(x.volume_m3) })); }
  let c = c0; const isM = (t, k) => t.tx_type === 'adjustment' && t.sub_type === 'Correction' && t.remarks === 'Measured volume' && String(t.to_loc) === k;
  for (let n = 0; n < 12; n++) {
    const off = measuredOff(c).filter((l) => keys.includes(l.key) && Math.abs(l.diff_m3) > (n ? 1e-6 : 0));
    if (!off.length) break;
    for (const l of off) {
      const t = fl.tx.find((x) => isM(x, l.key));
      if (t) t.volume_m3 = Math.round((Number(t.volume_m3) + l.diff_m3) * 1e7) / 1e7;
      else fl.tx.push({ tx_type: 'adjustment', sub_type: 'Correction', to_loc: l.key, volume_m3: Math.round(l.diff_m3 * 1e7) / 1e7, reference: null, remarks: 'Measured volume', entered_at: nowStamp() });
    }
    c = await cb.checkNow();
  }
  // A correction that came back to nothing is taken out.
  for (let i = fl.tx.length - 1; i >= 0; i--) if (keys.some((k) => isM(fl.tx[i], k)) && Math.abs(fl.tx[i].volume_m3) < 1e-6) fl.tx.splice(i, 1);
  toast(`${keys.length} tank${keys.length > 1 ? 's' : ''} now close${keys.length > 1 ? '' : 's'} at the measured volume. The correction${keys.length > 1 ? 's are' : ' is'} under Adjustment, Mud volume. Save the report to keep ${keys.length > 1 ? 'them' : 'it'}.`);
  await cb.changed(true);
}
// The day's balance in figures (m³): what the report before ended with, in, out, what there should be and what there is.
function balanceSum(c) {
  const t = c.totals; const op = ((c.balance || {}).checks || []).find((x) => x.key === 'opening'); const dOpen = op ? (op.items || []).reduce((a, i) => a + i.diff_m3, 0) : 0;
  const adj = t.adjust_m3 || 0;
  const start = t.opening_m3 - dOpen; const inn = t.received_m3 + t.product_m3 + t.weight_m3 + Math.max(0, adj); const out = t.loss_m3 + t.sent_out_m3 + Math.max(0, -adj);
  const should = start + inn - out;
  // What there is: the measured volume of a tank where one was typed, else the calculated one.
  const is = t.closing_m3 + measuredOff(c).reduce((a, l) => a + l.diff_m3, 0);
  return { start, inn, out, should, is, diff: is - should };
}
function balanceLine(c, n) {
  const s = balanceSum(c); const u = ul('volume');
  const f = (v, l, k = '') => `<span class="tb-f ${k}"><small>${l}</small><b>${esc(bv(v))}</b></span>`;
  return `<div class="tb ${n ? 'bad' : 'ok'}"><span class="tb-t">Volume balance <small>(${esc(u)})</small></span>
    ${f(s.start, 'Start of day')}<i>+</i>${f(s.inn, 'In')}<i>−</i>${f(s.out, 'Out')}<i>=</i>${f(s.should, 'Should be')}<span class="tb-sep"></span>${f(s.is, 'In tanks and hole')}<span class="tb-sep"></span>${f(s.diff, 'Difference', bzero(s.diff) ? 'zero' : 'off')}
    <span class="spacer"></span><button class="btn sm ${n ? 'primary' : ''}" type="button" id="txBalGo">${n ? `⚠ ${n} to correct · show` : '✓ Balanced · details'}</button></div>`;
}
// Volumes in the check details come as ⟦m3⟧: shown in the volume unit of the well.
const balText = (s) => String(s || '').replace(/⟦([^⟧]+)⟧/g, (m, n) => `${bv(Number(n))} ${ul('volume')}`);
// Result of the volume balance check: one line per check, with what was compared.
// 14.0 "Check volume balance": each thing to correct in plain words
// with a button to go to it and, where the answer is clear, one to fix it. issues: the checks of the report that hold
// the volumes back (14.0 lines and the mixes). Returns { html, acts, n } (acts: what each button does).
// Build 92: today's balance, always shown at the top of 14.0: one line in plain words, then the same by system. The mud
// moved between the systems and the mud the well takes have their own columns; both add up to 0 for the location.
function balanceToday(c) {
  const N = (v) => !bzero(v);
  const n2 = (v) => bv(v);
  const sg = (v) => (!N(v) ? '–' : bv(v, true));
  const S = (f) => { const xs = (c.locations || []).filter(f); const s = (k) => xs.reduce((a, l) => a + (Number(l[k]) || 0), 0);
    return { n: xs.length, open: s('opening_m3'), mixed: s('mixed'), recv: s('whole_mud'), moved: s('transfer_in') - s('transfer_out_int'), hole: s('fill'), loss: s('loss'), out: s('sent_out'), adj: s('adj'), close: s('closing_m3') }; };
  const G = [['Active system', (l) => l.kind !== 'hole' && l.system !== 'reserve'], ['Reserve system', (l) => l.kind !== 'hole' && l.system === 'reserve'], ['Well (hole)', (l) => l.kind === 'hole']].map(([l, f]) => [l, S(f)]).filter(([, r]) => r.n);
  const T = S(() => true);
  const step = (label, v, sign, cls = '') => `<span class="bt-op">${sign}</span><span class="bt-step ${cls}"><b>${esc(n2(sign === '=' || !sign ? v : Math.abs(v)))}</b><small>${esc(label)}</small></span>`;
  const eq = [step('start of the day', T.open, ''), step('mixed', T.mixed, '+', 'in'), step('received', T.recv, '+', 'in'), step('lost', T.loss, '−', 'out'), step('sent out', T.out, '−', 'out')];
  if (N(T.adj)) eq.push(step('adjusted', T.adj, T.adj < 0 ? '−' : '+'));
  // Mud for the hole not (or too much) taken from the tanks: without it the line would not add up.
  if (N(T.hole)) eq.push(step('hole and tanks do not match', T.hole, T.hole < 0 ? '−' : '+', 'miss'));
  eq.push(step(`end of the day (${ul('volume')})`, T.close, '=', 'end'));
  const adj = N(T.adj) || G.some(([, r]) => N(r.adj));
  const row = (label, r, cls = '') => `<tr class="${cls}"><td>${label}</td><td class="num">${n2(r.open)}</td><td class="num in">${sg(r.mixed)}</td><td class="num in">${sg(r.recv)}</td><td class="num">${sg(r.moved)}</td><td class="num">${sg(r.hole)}</td><td class="num out">${sg(-r.loss)}</td><td class="num out">${sg(-r.out)}</td>${adj ? `<td class="num">${sg(r.adj)}</td>` : ''}<td class="num close"><b>${n2(r.close)}</b></td></tr>`;
  return `<div class="bt-eq">${eq.join('')}</div>
    <div class="checks"><table class="data compact bal-sum"><thead><tr><th>Where (${esc(ul('volume'))})</th><th class="num">Start of day</th><th class="num">Mixed</th><th class="num">Received</th><th class="num">Moved between tanks</th><th class="num">Mud for the hole</th><th class="num">Lost</th><th class="num">Sent out</th>${adj ? '<th class="num">Adjusted</th>' : ''}<th class="num">End of day</th></tr></thead>
    <tbody>${G.map(([l, r]) => row(esc(l), r)).join('')}</tbody><tfoot>${row('<b>Total</b>', T, 'tot')}</tfoot></table></div>`;
}
function balancePanel(B, c, issues = []) {
  const hadIssues = issues.length > 0;
  const u = ul('volume');
  const vol = (v) => `${bv(v)} ${u}`;
  const sg = (v) => (bzero(v) ? '–' : bv(v, true));
  const acts = [];
  const act = (label, x, primary = false) => { acts.push(primary ? { ...x, fix: true } : x); return `<button class="btn sm ${primary ? 'primary' : ''}" type="button" data-bact="${acts.length - 1}">${esc(label)}</button>`; };
  const go = (x) => act('Go to it ›', x);
  // Things to correct.
  const cards = [];
  const card = (title, items, hint = '') => cards.push({ title, items, hint });
  const it = (text, ...btns) => ({ text, btns: btns.join('') });
  const bad = (B.checks || []).filter((x) => !x.ok && x.key !== 'lines');
  for (const x of bad) {
    const I = x.items || [];
    // A tank out of range is also an entry to correct: shown once, here, with the link of that check (and its quick fix).
    const goLim = (i) => { const e = issues.find((y) => String(y.message || '').startsWith(`${i.name}: closing volume`)); if (e) issues = issues.filter((y) => y !== e); return e ? act('Go to it ›', { check: e }) : go({ row: i.key }); };
    const src = c.totals.fill_loc; const fillsHole = (i) => i.kind === 'below' && i.key === src && c.totals.hole_fill_m3 > 0;
    if (x.key === 'opening') card(`The day does not start with what report #${(I[0] || {}).report_no} ended with`, I.map((i, k) => it(`${i.name} starts at ${vol(i.opening_m3)}; report #${i.report_no} ends at ${vol(i.closing_m3)} (${sg(i.diff_m3)} ${u}).`,
      go({ row: i.key }), ...(k ? [] : [act(`Update report #${i.report_no}`, { carry: true }, true)]))), `The hole, a BHA or a tank of report #${(I[0] || {}).report_no} was changed after it was saved. Updating works its volumes out again; what you typed there stays.`);
    else if (x.key === 'limits') card('Tanks out of range', I.map((i) => (fillsHole(i)
      ? (issues = issues.filter((y) => !String(y.message || '').startsWith(`${i.name}: closing volume`)), it(`All the mud for the hole (${vol(c.totals.hole_fill_m3)}) is taken from ${i.name}, which does not hold that much.`, go({ hole: true }), act('Take it from the Active system', { hole: true, click: '[data-fillsys="sys:active"]' }, true)))
      : i.kind === 'below'
      ? it(`${i.name} would close at ${vol(i.closing_m3)}: more is taken out of it today than it holds.`, goLim(i))
      : it(`${i.name} would hold ${vol(i.closing_m3)}, more than its capacity of ${vol(i.capacity_m3)}.`, goLim(i)))), 'Lower what is taken out of the tank (or put into it): a transfer, a loss, the hole fill or a mix.');
    else if (x.key === 'transfers' && I.length) {
      const i = I[0]; const sysN = i.system === 'reserve' ? 'Reserve' : 'Active';
      issues = issues.filter((y) => !/^Hole fill/.test(String(y.message || '')));
      if (i.short_m3 > 0) card('Not enough mud for the hole', [it(`The well takes ${vol(i.fill_m3)} today; the ${sysN} system is ${vol(i.short_m3)} short.`, go({ hole: true }), act(`Take it from the ${sysN === 'Active' ? 'Reserve' : 'Active'} system`, { hole: true, click: `[data-fillsys="sys:${sysN === 'Active' ? 'reserve' : 'active'}"]` }))], 'Or put more mud into these tanks: a receipt, a mix or a tank transfer.');
      else card('Mud for the hole', [it(`The well ${i.fill_m3 < 0 ? 'gives back' : 'takes'} ${vol(Math.abs(i.fill_m3))} today, but the volumes typed before for each tank add up to ${vol(Math.abs(i.fill_m3 - i.untaken_m3))}.`, go({ hole: true }), act('Share it over the tanks', { hole: true, click: '[data-fillauto]' }, true))], 'The program shares it over the tanks by what each holds.');
    } else if (x.key === 'transfers') card('Transfers do not add up', [it(balText(x.detail), go({ sub: 'transfer', sel: '#flT' }))]);
    else if (x.key === 'receipts') card('Mud received not all put into tanks', I.map((i) => it(`Receipt (line ${i.ui_ix + 1}): ${vol(i.sum_m3)} of ${vol(i.total_m3)} put into tanks; ${vol(i.total_m3 - i.sum_m3)} ${i.total_m3 > i.sum_m3 ? 'still to put into a tank' : 'too much'}.`,
      go({ sub: 'receipt', sel: `#flT tr[data-fx="${i.ui_ix}"]` }), act('Split by tank volume', { sub: 'receipt', click: `[data-dsplit="vol:${i.ui_ix}"]` }, true))));
    else if (x.key === 'measured') card('Strapped volumes differ from the calculated ones', I.map((i) => it(`${i.name}: strapped ${vol(i.measured_m3)}, calculated ${vol(i.closing_m3)} (${sg(i.diff_m3)} ${u}).`,
      go({ row: i.key }), act('Book the difference', { book: i.key }, true))), 'Booking adds a correction so the closing equals the strapped volume.');
    else if (x.key === 'locations') card('A tank does not add up', I.map((i) => it(`${i.name}: the closing is ${sg(i.diff_m3)} ${u} off its movements. Save the report and check again.`, go({ row: i.key }))));
    else if (x.key === 'hole') card('Hole volume', [it(`The hole closes ${sg(x.diff_m3 || 0)} ${u} off the calculated hole volume (${balText(x.detail)}).`, go({ hole: true }))]);
    else if (x.key === 'stock') card('Whole mud stock below zero', I.map((i) => it(`${i.name}: stock would be ${vol(i.closing_m3)}; more is used or sent out than was received.`, go({ sel: '#flStock' }))));
    else card(x.label, [it(balText(x.detail))]);
  }
  if (issues.length) card('Entries to correct', issues.map((e) => it(msgUnits(e.message), act('Go to it ›', { check: e }))), 'Each one opens the line to change, with a quick fix where there is one.');
  else if (!hadIssues && (B.checks || []).some((x) => x.key === 'lines' && !x.ok)) card('Entries to correct', [it(balText((B.checks.find((x) => x.key === 'lines') || {}).detail), act('Show the checks', { checks: true }))]);
  const fixes = acts.filter((x) => x.fix).length;
  const n = cards.reduce((a, k) => a + k.items.length, 0);
  const ok = !n;
  const passed = (B.checks || []).filter((x) => x.ok).length;
  const html = `<div class="bal-panel ${ok ? 'ok' : 'bad'}"><div class="bal-head"><span class="bal-ic">${ok ? '✓' : '⚠'}</span><div><b>${ok ? 'Volume balanced' : `${n} thing${n === 1 ? '' : 's'} to correct before the volume balances`}</b>
    <div class="small">${ok ? 'Every volume adds up, from the opening to the closing of this report.' : 'Click “Go to it” to open the line, or the green button to let the program correct it. You can change what it fills in.'}</div></div><span class="spacer"></span>${fixes > 1 && can('edit') ? `<button class="btn primary" id="flBalAll" type="button" title="Does every green button below, one after the other">Correct ${fixes} for me</button>` : ''}<button class="btn sm" id="flBalClose" type="button">Close</button></div>
    ${cards.map((k) => `<div class="bal-card"><div class="bal-ct">✗ ${esc(k.title)}</div>${k.hint ? `<div class="muted small">${esc(k.hint)}</div>` : ''}<ul>${k.items.map((i) => `<li><span>${esc(i.text)}</span><span class="bal-acts">${i.btns}</span></li>`).join('')}</ul></div>`).join('')}
    <details class="bal-all"><summary>All ${(B.checks || []).length} checks (${passed} pass)</summary><ul class="bal-list">${(B.checks || []).map((x) => `<li class="${x.ok ? 'ok' : 'bad'}"><span class="bal-mk">${x.ok ? '✓' : '✗'}</span><span><b>${esc(x.label)}</b><br><span class="muted small">${esc(balText(x.detail))}</span></span></li>`).join('')}</ul></details></div>`;
  return { html, acts, n };
}
// The earlier reports whose saved volumes are out of date, brought up to date after a confirmation that lists them.
async function balCarry(cb) {
  const list = await call('fluidCarryCheck', cb.reportId);
  if (!list.length) { await cb.redraw(); return true; }
  const t = list.map((d) => `Report #${d.report_no}: ${d.items.map((i) => `${i.name} ${bv(i.opening_m3)} → ${bv(i.closing_m3)} ${ul('volume')}`).join(', ')}`).join('\n');
  if (!window.confirm(`Update the saved volumes of ${list.length > 1 ? `${list.length} earlier reports` : `report #${list[0].report_no}`}?\n\n${t}\n\nThe reports after ${list.length > 1 ? 'them' : 'it'} start from the new volumes. What was typed on the reports is not changed.`)) return false;
  const done = await call('fluidCarryUpdate', cb.reportId);
  await cb.redraw();
  toast(`Report${done.length > 1 ? 's' : ''} ${done.map((d) => `#${d.report_no}`).join(', ')} updated: this report starts with what the report before ended with.`);
  return true;
}
// Every correction the program can make by itself, one after the other (each one can change what is left).
async function balFixAll(body, fl) {
  const cb = body._flCb; const tried = new Set(); let done = 0;
  for (let n = 0; n < 20; n++) {
    const c = await cb.checkNow();
    const P = balancePanel(c.balance, c, body._balIssues ? body._balIssues() : []);
    const x = P.acts.find((y) => y.fix && !tried.has(JSON.stringify(y)));
    if (!x) break;
    tried.add(JSON.stringify(x));
    if (x.carry) { if (await balCarry(cb)) done += 1; continue; }
    if (x.book) { await bookMeasured(fl, cb, measuredOff(c).map((l) => l.key)); done += 1; continue; }
    balAct(body, fl, x); done += 1;
    await new Promise((res) => setTimeout(res, 100)); await cb.wait();
  }
  const c = await cb.checkNow(); fl.showBal = true; await cb.redraw();
  const left = balancePanel(c.balance, c, body._balIssues ? body._balIssues() : []).n;
  toast(left ? `${done} corrected, ${left} left for you: click “Go to it”.` : 'Everything is corrected: the volume balances. Save the report to keep it.', !!left);
}
// A button of the volume balance panel: go to the row (opening the sub-tab first), click a fix, or open a check.
function balAct(body, fl, x) {
  const cb = body._flCb;
  if (x.check) { if (body._goCheck) body._goCheck(x.check); return; }
  if (x.carry) { balCarry(cb); return; }
  if (x.book) { bookMeasured(fl, cb, [x.book]); return; }
  if (x.checks) { const e = $('#s2check'); if (e) goFlash(e); return; }
  if (x.sub && fl.sub !== x.sub) { fl.sub = x.sub; fluidsTab(body, fl, cb); }
  if (x.hole || x.row) { const d = $(`[data-fold="${x.hole ? 'hole' : 'pits'}"]`, body); if (d) d.open = true; }
  if (x.click) {
    const b = $(x.click, body);
    if (!b) { toast('Nothing to fill in here: open the line and type the volumes.', true); return; }
    goFlash(b.closest('.fill-src, .fl-dist-box, tr') || b);
    b.click(); return;
  }
  const el = x.row ? $(`#flLoc tr[data-lk="${CSS.escape(x.row)}"]`, body) : x.hole ? ($('#flHole .fill-src', body) || $('#flHole', body)) : x.sel ? $(x.sel, body) : null;
  goFlash(el);
}
// Fluids in the well other than mud (3.1 Well profile intervals and cement behind casing of 2.0).
function otherFluidsTable(c) {
  const o = c.other || { fluids: [], cement: [], fluids_m3: 0, cement_m3: 0 };
  const t = c.totals; const vol = (v, d = 2) => dv(v, 'volume', d) || '0';
  if (!(o.fluids || []).length && !(o.cement || []).length) return '<div class="muted small" style="margin-bottom:8px">Only mud in the well. Assign a fluid (for example a cement plug) to a depth interval in 3.1 Well profile; set a casing as cemented in 2.0 Cased hole.</div>';
  return `<div class="checks"><table class="data compact inv-stock" id="flOtherT"><thead><tr><th>Fluid</th><th>Where</th><th class="num">${uh('Top', 'depth')}</th><th class="num">${uh('Bottom', 'depth')}</th><th class="num">${uh('Volume', 'volume')}</th><th>In the inventory</th></tr></thead><tbody>
    ${(o.fluids || []).map((f) => `<tr><td><span class="fl-sw" style="background:${esc(wpFluidColor(f.fluid))}"></span><b>${esc(f.fluid)}</b></td><td>In the hole (3.1)</td><td class="num">${esc(dv(f.top_md_m, 'depth', 1))}</td><td class="num">${esc(dv(f.bottom_md_m, 'depth', 1))}</td><td class="num close"><b>${esc(vol(f.volume_m3))}</b></td><td class="muted small">taken off the mud in the hole</td></tr>`).join('')}
    ${(o.cement || []).map((r) => `<tr><td><span class="fl-sw" style="background:#9e9e9e"></span><b>Cement behind ${esc(r.description)}</b></td><td>Annulus (2.0)${r.cased_m3 > 1e-9 ? ` <span class="muted small">open hole ${esc(vol(r.open_m3))} · cased ${esc(vol(r.cased_m3))}</span>` : ''}</td><td class="num">${esc(dv(r.toc_md_m, 'depth', 1))}</td><td class="num">${esc(dv(r.shoe_md_m, 'depth', 1))}</td><td class="num close"><b>${esc(vol(r.volume_m3))}</b></td><td class="muted small">behind the casing, not in the mud</td></tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="4"><b>Other fluids in the well</b></td><td class="num"><b>${esc(vol(o.total_m3))}</b></td><td></td></tr>
    <tr><td colspan="4">Mud in the hole${t.hole_auto ? ' (calculated)' : ''}</td><td class="num">${esc(vol(t.hole_m3))}</td><td></td></tr>
    <tr><td colspan="4"><b>Total fluid in the well</b></td><td class="num"><b>${esc(vol(t.in_well_m3))}</b></td><td></td></tr></tfoot></table></div>`;
}
function fluidStockTable(c) {
  const vol = (v, d = 2) => (v === null || v === undefined ? '' : dv(v, 'volume', d));
  const sg = (v) => (Math.abs(v) < 5e-7 ? '' : `${v > 0 ? '+' : '−'}${dv(Math.abs(v), 'volume', 2)}`);
  if (!c.stock.length) return '<div class="empty">No whole mud from the fluid master on location yet.</div>';
  return `<table class="data compact inv-stock" id="flStockT"><thead><tr><th>Fluid</th><th class="num">${uh('MW', 'mud_weight')}</th><th class="num">Unit price</th><th class="num">${uh('Opening', 'volume')}</th><th class="num">Received</th><th class="num">Used</th><th class="num">Backload</th><th class="num">Lost</th><th class="num">${uh('Closing stock', 'volume')}</th><th class="num">Cost today</th><th class="num">Stock value</th></tr></thead>
    <tbody>${c.stock.map((s) => `<tr class="${s.closing < -1e-6 ? 'neg' : ''}"><td><b>${esc(s.name)}</b> <span class="muted small">${esc(s.code)}</span></td><td class="num">${esc(s.mw_kgm3 ? dv(s.mw_kgm3, 'mud_weight', 1) : '')}</td><td class="num">${s.unit_price === null || s.unit_price === undefined ? '' : `${esc(flMoney(s.unit_price))} <span class="muted small">/ ${esc(s.unit_size || '?')}</span>`}</td>
      <td class="num">${esc(vol(s.opening))}</td><td class="num in">${esc(sg(s.received))}</td><td class="num out">${esc(sg(-s.used))}</td><td class="num out">${esc(sg(-s.backload))}</td><td class="num out">${esc(sg(-s.lost))}</td><td class="num close"><b>${esc(vol(s.closing))}</b></td><td class="num">${s.cost ? esc(flMoney(s.cost)) : ''}</td><td class="num">${s.value === null ? '' : esc(flMoney(s.value))}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="9"><b>Total</b></td><td class="num"><b>${esc(flMoney(c.totals.fluid_cost))}</b></td><td class="num"><b>${esc(flMoney(c.totals.stock_value))}</b></td></tr></tfoot></table>`;
}
function fluidSummary(c) {
  const t = c.totals;
  const vol = (v, d = 1) => dv(v, 'volume', d) || '0';
  const pct = (v) => (t.closing_m3 > 1e-9 ? `${(v / t.closing_m3 * 100).toFixed(0)} %` : '');
  return `<table class="data compact"><thead><tr><th>System / fluid</th><th class="num">${uh('Volume', 'volume')}</th><th class="num">Share</th></tr></thead><tbody>
    <tr><td>Active pits (Active, Suction)</td><td class="num">${esc(vol(t.active_m3))}</td><td class="num">${pct(t.active_m3)}</td></tr>
    <tr><td>Hole${t.hole_auto ? ' (calculated)' : ''}</td><td class="num">${esc(vol(t.hole_m3))}</td><td class="num">${pct(t.hole_m3)}</td></tr>
    <tr><td><b>Circulating volume</b></td><td class="num"><b>${esc(vol(t.circulating_m3))}</b></td><td class="num">${pct(t.circulating_m3)}</td></tr>
    <tr><td>Reserve and storage</td><td class="num">${esc(vol(t.reserve_m3))}</td><td class="num">${pct(t.reserve_m3)}</td></tr>
    ${c.by_fluid.map((g) => `<tr class="sub"><td>${g.color ? `<span class="fl-sw" style="background:${esc(g.color)}"></span>` : ''}${esc(g.fluid_type)} <span class="muted small">${g.locations} location${g.locations > 1 ? 's' : ''}</span></td><td class="num">${esc(vol(g.closing_m3))}</td><td class="num">${pct(g.closing_m3)}</td></tr>`).join('')}
    </tbody><tfoot><tr><td><b>Total on location</b></td><td class="num"><b>${esc(vol(t.closing_m3))}</b></td><td></td></tr></tfoot></table>`;
}

// Active inventory: what is on location at the end of the report day, products (13.0) and fluids (14.0) together.
function activeInventoryTab(body, iv, ic, fl, fc, cb) {
  const t = fc.totals; const p = ic.totals;
  const fq = (v) => (v === null || v === undefined ? '' : (+Number(v).toFixed(3)).toLocaleString('en-US', { maximumFractionDigits: 3 }));
  const vol = (v, d = 1) => dv(v, 'volume', d) || '0';
  const all = !!fl.invAll;
  const prods = ic.stock.filter((x) => all || Math.abs(x.closing) > 1e-9);
  const onLoc = ic.stock.filter((x) => x.closing > 1e-9).length;
  const status = (x) => (x.closing < -1e-9 ? '<span class="tag bad">negative</span>' : Math.abs(x.closing) <= 1e-9 ? '<span class="tag">out of stock</span>' : x.below_min ? '<span class="tag warn">below minimum</span>' : '<span class="tag ok">OK</span>');
  const bar = (pct) => (pct === null ? '' : `<span class="fill-bar"><span style="width:${Math.max(0, Math.min(100, pct)).toFixed(0)}%"></span></span> ${pct.toFixed(0)} %`);
  const backBtn = (id) => `<button class="btn back-btn" id="${id}" type="button" title="Back to ${esc(cb.backName || 'the report')}">← Back to report <small>${esc(cb.backName || '')}</small></button>`;
  const pitRows = (xs) => xs.map((l) => `<tr class="${l.closing_m3 < -1e-6 ? 'neg' : ''}"><td>${flSwatch(l)}<b>${esc(l.name)}</b> <span class="muted small">${esc(l.code || '')}</span>${l.status === 'Out of service' ? ' <span class="tag">out of service</span>' : ''}</td><td>${esc(l.kind === 'hole' ? (t.hole_auto ? 'Hole (calculated)' : 'Hole') : l.pit_type || '')}</td><td>${esc(l.fluid_type || '')}</td>
        <td class="num">${esc(vol(l.opening_m3, 2))}</td><td class="num close"><b>${esc(vol(l.closing_m3, 2))}</b></td><td class="num">${esc(l.capacity_m3 ? vol(l.capacity_m3) : '')}</td><td>${bar(l.fill_pct)}</td><td class="num">${l.measured_m3 === null ? '' : esc(vol(l.measured_m3, 2))}</td></tr>`).join('');
  const pitHead = `<thead><tr><th>Location</th><th>Type</th><th>Fluid</th><th class="num">${uh('Opening', 'volume')}</th><th class="num">${uh('Closing', 'volume')}</th><th class="num">${uh('Capacity', 'volume')}</th><th>Fill</th><th class="num">${uh('Measured', 'volume')}</th></tr></thead>`;
  const sumRow = (label, xs) => `<tfoot><tr><td colspan="3"><b>${esc(label)}</b></td><td class="num">${esc(vol(xs.reduce((a, l) => a + l.opening_m3, 0), 2))}</td><td class="num close"><b>${esc(vol(xs.reduce((a, l) => a + l.closing_m3, 0), 2))}</b></td><td class="num">${esc(vol(xs.filter((l) => l.kind === 'pit').reduce((a, l) => a + (l.capacity_m3 || 0), 0)))}</td><td colspan="2"></td></tr></tfoot>`;
  const act = (fc.tanks || fc.locations).filter((l) => l.system !== 'reserve');
  const res = (fc.tanks || fc.locations).filter((l) => l.system === 'reserve');
  body.innerHTML = `<div class="inv-top">${backBtn('aiBack')}<span class="spacer"></span><button class="btn sm" data-go="2.13" type="button">13.0 Daily transaction</button></div>
    ${secHead('inv', '<span class="muted sec-sub">on location at the end of this report: products and fluids from 13.0 Daily transaction (Active system and Reserve pits)</span>')}
    <div class="pump-kpis" id="aiKpis">
      <div class="kpi"><div class="k">Fluid on location</div><div class="v">${esc(vol(t.closing_m3))} <small>${esc(ul('volume'))}</small></div><div class="s">pits ${esc(vol(t.active_m3 + t.reserve_m3))} · hole ${esc(vol(t.hole_m3))}</div></div>
      <div class="kpi"><div class="k">Circulating volume</div><div class="v">${esc(vol(t.circulating_m3))} <small>${esc(ul('volume'))}</small></div><div class="s">active pits + hole${t.hole_auto ? ' (calculated)' : ''}</div></div>
      <div class="kpi"><div class="k">Reserve and storage</div><div class="v">${esc(vol(t.reserve_m3))} <small>${esc(ul('volume'))}</small></div><div class="s">of ${esc(vol(t.capacity_m3))} pit capacity in all</div></div>
      <div class="kpi"><div class="k">Products on location</div><div class="v">${onLoc}</div><div class="s">${p.below_min ? `${p.below_min} below minimum` : 'none below minimum'}</div></div>
      <div class="kpi"><div class="k">Stock value</div><div class="v">${esc(flMoney(p.stock_value + t.stock_value))}</div><div class="s">products ${esc(flMoney(p.stock_value))} · whole mud ${esc(flMoney(t.stock_value))}</div></div>
    </div>
    ${fc.balance ? `<div class="bal-line">${fc.balance.ok ? '<span class="bal-chip ok">✓ Volumes balanced · no discrepancy</span>' : `<span class="bal-chip bad">⚠ ${fc.balance.discrepancies} volume discrepanc${fc.balance.discrepancies === 1 ? 'y' : 'ies'}: see 13.0 Daily transaction → Check volume balance</span>`}</div>` : ''}
    <h3 class="inv-h act">Active system <span class="muted small">Active and Suction pits and the hole: circulated</span></h3>
    <div class="checks"><table class="data compact inv-stock" id="aiActive">${pitHead}<tbody>${pitRows(act) || '<tr><td colspan="8" class="empty">No Active pits.</td></tr>'}</tbody>${sumRow('Circulating volume (active pits + hole)', act)}</table></div>
    <h3 class="inv-h res">Reserve pits <span class="muted small">reserve and storage, not circulated</span></h3>
    <div class="checks"><table class="data compact inv-stock" id="aiReserve">${pitHead}<tbody>${pitRows(res) || '<tr><td colspan="8" class="empty">No Reserve pits on this report.</td></tr>'}</tbody>${sumRow('Reserve and storage', res)}</table></div>
    <h3>Fluids in the well other than mud</h3>
    ${otherFluidsTable(fc)}
    <div class="checks" style="margin-top:8px">${fluidSummary(fc)}</div>
    <h3>Whole mud stock</h3>
    <div class="checks">${fluidStockTable(fc)}</div>
    <div class="toolbar" style="margin-top:14px"><h3 style="margin:0">Products</h3><span class="spacer"></span><label class="check-line" style="margin:0"><input type="checkbox" id="aiAll" ${all ? 'checked' : ''}> Show products with no stock</label></div>
    <div class="checks"><table class="data compact inv-stock" id="aiProducts"><thead><tr><th>Product</th><th>Category</th><th>Unit</th><th class="num">Closing stock</th><th class="num">Min.</th><th>Status</th><th class="num">Used today</th><th class="num">Price</th><th class="num">Value</th></tr></thead>
      <tbody>${prods.map((x) => `<tr class="${x.closing < -1e-9 ? 'neg' : x.below_min ? 'low' : ''}"><td><b>${esc(x.name)}</b> <span class="muted small">${esc(x.code)}</span></td><td>${esc(x.category || '')}</td><td>${esc(x.unit || '')}</td>
        <td class="num close"><b>${fq(x.closing)}</b></td><td class="num">${x.min_stock === null || x.min_stock === undefined ? '' : fq(x.min_stock)}</td><td>${status(x)}</td><td class="num">${x.consumption ? fq(x.consumption) : ''}</td><td class="num">${esc(flMoney(x.price))}</td><td class="num">${x.value === null ? '' : esc(flMoney(x.value))}</td></tr>`).join('') || '<tr><td colspan="9" class="empty">No products on location.</td></tr>'}</tbody>
      <tfoot><tr><td colspan="8"><b>Stock value</b></td><td class="num"><b>${esc(flMoney(p.stock_value))}</b></td></tr></tfoot></table></div>
    <p class="hint">Figures follow what is typed in 13.0 Daily transaction on this report, before it is saved.</p>
    <div class="inv-top" style="margin-top:10px">${backBtn('aiBack2')}</div>`;
  $$('[data-go]', body).forEach((b) => { b.onclick = () => cb.open(b.dataset.go); });
  for (const id of ['aiBack', 'aiBack2']) { const b = $(`#${id}`, body); if (b) b.onclick = () => (cb.back ? cb.back() : cb.open('2.14')); }
  $('#aiAll', body).onchange = (e) => { fl.invAll = e.target.checked; activeInventoryTab(body, iv, ic, fl, fc, cb); };
}

// 2.10 Mud properties: fluid type, salt of the water phase, up to six checks with their calculated values, and the
// rheological models fitted to the dial readings. md is the working copy; cb.changed(full) after every change.
const MUD_SOURCES = ['Flowline', 'Active pit', 'Suction pit', 'Reserve pit', 'Premix', 'Possum belly'];
function mudRows(md) {
  const F = MudCalc.FLUIDS[md.fluid_type] || MudCalc.FLUIDS.OBM; const S = MudCalc.SALTS[md.salt_type] || MudCalc.SALTS.CaCl2;
  const wbm = md.fluid_type === 'WBM';
  return [
    ['Sample'],
    { k: 'time', l: 'Time (hh:mm)', text: true }, { k: 'source', l: 'Sample from', text: true, list: 'dlMudSrc' },
    { k: 'depth', l: 'Depth', q: 'depth' }, { k: 'flowline_temp', l: 'Flowline temperature', q: 'temperature' },
    ['Density and viscosity'],
    { k: 'mw', l: 'Mud weight', q: 'mud_weight' }, { k: 'mw_temp', l: 'Mud weight temperature', q: 'temperature' }, { k: 'fv', l: 'Funnel viscosity', q: 'funnel_viscosity' },
    ['Rheology'],
    { k: 'rheo_temp', l: 'Rheology temperature', q: 'temperature' },
    ...MudCalc.SPEEDS.map((s) => ({ k: `r${s}`, l: `${s} rpm dial reading` })),
    { c: 'pv', l: 'PV = θ600 − θ300', q: 'viscosity' }, { c: 'yp', l: 'YP = θ300 − PV', q: 'stress' }, { c: 'lsryp', l: 'LSRYP = 2 × θ3 − θ6', q: 'stress' },
    { k: 'gel10s', l: 'Gel 10 sec', q: 'stress' }, { k: 'gel10m', l: 'Gel 10 min', q: 'stress' }, { k: 'gel30m', l: 'Gel 30 min', q: 'stress' },
    ['Filtration'],
    ...(wbm ? [{ k: 'api_fl', l: 'API filtrate', q: 'fluid_loss' }, { k: 'api_cake', l: 'API cake', q: 'cake_thickness' }] : []),
    { k: 'hthp_fl', l: 'HTHP filtrate', q: 'fluid_loss' }, { k: 'hthp_temp', l: 'HTHP temperature', q: 'temperature' }, { k: 'hthp_cake', l: 'HTHP cake', q: 'cake_thickness' },
    ['Retort'],
    { k: 'oil', l: `${F.base} content`, q: 'percent' }, { k: 'water', l: 'Water content', q: 'percent' },
    { c: 'total_solids', l: `Total solids = 100 − ${F.base.toLowerCase()} − water`, u: '%vol' },
    ...(wbm ? [{ k: 'sand', l: 'Sand content', q: 'percent' }] : [{ c: 'ratio', l: `${F.ratio} ratio`, text: true }]),
    ['Chemistry'],
    ...(wbm ? [
      { k: 'ph', l: 'pH' }, { k: 'pm', l: 'Mud alkalinity (Pm)', q: 'titration' }, { k: 'pf', l: 'Filtrate alkalinity (Pf)', q: 'titration' }, { k: 'mf', l: 'Filtrate alkalinity (Mf)', q: 'titration' },
      { k: 'cl', l: 'Chlorides', q: 'concentration_ion' }, { k: 'ca', l: 'Calcium', q: 'concentration_ion' }, { k: 'hardness', l: 'Total hardness', q: 'concentration_ion' },
      { k: 'mbt', l: 'MBT (bentonite equivalent)', q: 'concentration' }, { k: 'kcl', l: 'KCl', q: 'percent' },
    ] : [
      { k: 'pom', l: 'Whole mud alkalinity (POM)', q: 'titration' }, { c: 'lime', l: 'Excess lime = 1.295 × POM', q: 'concentration' },
      { k: 'es', l: 'Electrical stability', q: 'voltage' }, { k: 'cl', l: 'Whole mud chlorides', q: 'concentration_ion' },
    ]),
    [`Water phase · ${S.label}`],
    ...(S.clFactor ? [
      { c: 'salt_mgl', l: `${S.short} = ${S.clFactor} × chlorides${wbm ? ' (filtrate)' : ' (whole mud)'}`, q: 'concentration_ion' },
      { c: 'salt_wt', l: `${S.short} in the water phase`, u: '%wt', d: 2 }, { c: 'brine_sg', l: 'Brine density', q: 'density', sg: true },
    ] : [
      { k: 'salt_wt', l: 'Sodium formate in the brine (measured)', u: '%wt' }, { k: 'brine_sg', l: 'Brine SG (measured)', u: 'SG' },
    ]),
    { c: 'wps_ppm', l: 'Water phase salinity', u: 'ppm', d: 0 }, { c: 'wps_mgl', l: 'Water phase salinity', q: 'concentration_ion', d: 0 },
    { c: 'brine_vol', l: 'Brine = water ÷ (brine SG × (1 − %wt/100))', u: '%vol' },
    ['Solids analysis'],
    { c: 'corrected_solids', l: `Corrected solids = 100 − ${F.base.toLowerCase()} − brine`, u: '%vol' },
    { c: 'solids_sg', l: 'Average solids density', q: 'density', sg: true },
    { c: 'lgs_vol', l: md.caco3_on ? 'Low gravity solids (LGS), before the CaCO3 correction' : 'Low gravity solids (LGS)', u: '%vol' }, { c: 'hgs_vol', l: 'High gravity solids (HGS)', u: '%vol' },
    { c: 'lgs_kgm3', l: md.caco3_on ? 'Low gravity solids (LGS), before the CaCO3 correction' : 'Low gravity solids (LGS)', q: 'concentration' }, { c: 'hgs_kgm3', l: 'High gravity solids (HGS)', q: 'concentration' },
    // Optional: LGS corrected for calcium carbonate (switched on beside the LGS SG). Build 90: the corrected LGS can be
    // typed, as a percentage or as a value (caco3_mode); blank = LGS − CaCO3. The DMR prints the corrected LGS.
    ...(md.caco3_on ? [
      [`LGS corrected for CaCO3 · CaCO3 SG ${md.caco3_sg ?? MudCalc.DEFAULTS.caco3_sg} · correcting the LGS ${md.caco3_mode === 'mass' ? 'value' : 'percentage'}`],
      { k: 'caco3', l: 'CaCO3 concentration', q: 'concentration' },
      { c: 'caco3_vol', l: 'CaCO3 = [CaCO3 ppb ÷ (CaCO3 SG × 350)] × 100', u: '%vol', d: 3 },
      ...(md.caco3_mode === 'mass'
        ? [{ k: 'lgs_corr_kgm3_in', l: 'Corrected LGS value, typed (blank = calculated from CaCO3)', q: 'concentration' }]
        : [{ k: 'lgs_corr_in', l: 'Corrected LGS %, typed (blank = LGS − CaCO3)', u: '%vol' }]),
      { c: 'lgs_corr_vol', l: 'Corrected operational LGS (to the DMR)', u: '%vol', d: 2 },
      { c: 'lgs_corr_kgm3', l: 'Corrected operational LGS (to the DMR)', q: 'concentration' },
    ] : []),
  ];
}

function mudTab(body, md, cb) {
  const F = MudCalc.FLUIDS[md.fluid_type]; const S = MudCalc.SALTS[md.salt_type];
  const rows = mudRows(md);
  const n = md.checks.length;
  const unitOf = (r) => (r.q ? ul(r.q) : r.u || (r.k && r.k.startsWith('r') && /^r\d+$/.test(r.k) ? 'θ' : ''));
  const inVal = (r, c) => (r.text ? (c[r.k] ?? '') : r.q ? dn(c[r.k], r.q) : (c[r.k] ?? ''));
  const calcVal = (r, x) => {
    if (!x) return '';
    let v = x[r.c];
    if (v === null || v === undefined) return '';
    if (r.text) return v;
    if (r.sg) v *= 1000;
    return r.q ? dv(v, r.q, r.d ?? (r.sg ? undefined : 2)) : Number(v).toLocaleString('en-US', { maximumFractionDigits: r.d ?? 1 });
  };
  const sp = cb.spec ? cb.spec() : null;
  const lim = (sp && sp.limits) || {};
  const keyOf = (r) => r.k || r.c;
  // Limits shown in the display units of the row.
  // Build 90: with the CaCO3 correction on, the LGS specification is judged on the corrected LGS (its row).
  const specKey = (r) => (keyOf(r) === 'lgs_corr_vol' ? 'lgs_vol' : keyOf(r));
  const limText = (r, L = lim[specKey(r)]) => {
    if (!L) return '';
    if (keyOf(r) === 'ratio') return L.text || '';
    const f = (v) => (r.q ? dv(v, r.q, r.d) : Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }));
    if (L.min !== null && L.max !== null) return L.min === L.max ? f(L.min) : `${f(L.min)} – ${f(L.max)}`;
    return L.min !== null ? `≥ ${f(L.min)}` : `≤ ${f(L.max)}`;
  };
  // Build 91: the specification comes from the mud programme and can be typed over.
  const specRow = (r) => specKey(r) === 'ratio' || MudCalc.SPEC.some((s) => s[0] === specKey(r));
  const specEdited = (r) => !!(sp && sp.edits && sp.edits[specKey(r)]);
  const specCell = (r) => {
    if (!specRow(r)) return '<td class="num spec-lim"></td>';
    const t = limText(r); const ed = specEdited(r);
    if (!can('edit')) return `<td class="num spec-lim">${esc(t)}</td>`;
    const P = sp && sp.programme_limits && sp.programme_limits[specKey(r)];
    const from = P ? `Mud programme: ${limText(r, P)}` : 'No value in the mud programme';
    return `<td class="num spec-lim ${ed ? 'spec-edited' : ''}"><span class="spec-in"><input data-spec="${esc(keyOf(r))}" value="${esc(t)}" title="${esc(`${from}. Type a range (12 - 18), a maximum (<= 5) or a minimum (>= 400); blank = no specification.`)}">${ed ? `<button class="x" type="button" data-specrm="${esc(keyOf(r))}" title="${esc(`Back to the mud programme (${P ? limText(r, P) : 'no value'})`)}">↺</button>` : ''}</span></td>`;
  };
  const cellCls = (r, i) => {
    const x = cb.getCheck().calc[i];
    const corr = !!(x && MudCalc.lgsOf(x).corrected);
    if (keyOf(r) === 'lgs_vol' && corr) return '';
    if (keyOf(r) === 'lgs_corr_vol' && !corr) return '';
    const st0 = x && x.spec && x.spec[specKey(r)]; return st0 ? `spec-${st0.status}` : '';
  };
  const cellTitle = { 'spec-ok': 'Within the mud programme specification', 'spec-low': 'Below the mud programme minimum', 'spec-high': 'Above the mud programme maximum' };
  const statusCell = (i) => {
    const x = cb.getCheck().calc[i];
    const s0 = (x && x.spec) || {};
    const keys = Object.keys(s0);
    const out = keys.filter((k) => s0[k].status !== 'ok');
    if (!keys.length) return '<span class="muted">–</span>';
    return out.length ? `<span class="badge bad">${out.length} out of spec</span>` : '<span class="badge ok">In spec</span>';
  };
  const sel = (k, list, cur) => `<select data-ms="${k}">${list.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  body.innerHTML = `${secHead('2.10')}${cb.bar ? cb.bar() : ''}
    <div class="formrow" id="mudSet">
      <div class="field"><label>Fluid type</label>${sel('fluid_type', Object.entries(MudCalc.FLUIDS).map(([k, f]) => [k, f.label]), md.fluid_type)}</div>
      ${md.fluid_type === 'WBM' ? '' : `<div class="field"><label>Salt of the brine (water phase)</label>${sel('salt_type', Object.entries(MudCalc.SALTS).map(([k, s]) => [k, s.label]), md.salt_type)}</div>`}
      <div class="field"><label>Weighting</label>${sel('weighting', [['weighted', 'Weighted mud'], ['unweighted', 'Non-weighted mud']], md.weighting || 'weighted')}</div>
      <div class="field"><label>${esc(F.base)} SG</label><input type="number" step="any" data-ms="base_sg" value="${esc(md.base_sg ?? '')}"></div>
      <div class="field"><label>LGS SG</label><input type="number" step="any" data-ms="lgs_sg" value="${esc(md.lgs_sg ?? '')}"></div>
      ${md.weighting === 'unweighted' ? '' : `<div class="field"><label>HGS SG</label><input type="number" step="any" data-ms="hgs_sg" value="${esc(md.hgs_sg ?? '')}"></div>`}
      <div class="field"><label>Rheological model for the report</label>${sel('rheo_model', Object.entries(MudCalc.MODELS), md.rheo_model)}</div>
      <div class="field"><label title="Takes the calcium carbonate out of the low gravity solids of the solids analysis">LGS correction for CaCO3</label><label style="display:flex;gap:8px;align-items:center;font-weight:normal;min-height:36px;white-space:nowrap;cursor:pointer"><input type="checkbox" id="mudCaco3" style="width:auto;margin:0;flex:none" ${md.caco3_on ? 'checked' : ''}> Show corrected LGS</label></div>
      ${md.caco3_on ? `<div class="field"><label>CaCO3 SG</label><input type="number" step="any" data-ms="caco3_sg" value="${esc(md.caco3_sg ?? MudCalc.DEFAULTS.caco3_sg)}"></div>
        <div class="field"><label title="Which LGS figure you correct; the other one follows with the LGS SG">Correct the LGS</label>${sel('caco3_mode', [['pct', 'LGS percentage (%vol)'], ['mass', `LGS value (${ul('concentration')})`]], md.caco3_mode === 'mass' ? 'mass' : 'pct')}</div>` : ''}
    </div>
    <div class="spec-bar" id="mudSpec">${sp && sp.programme ? `<div class="field"><label>${cb.fluidNo === 2 ? 'Specification of Fluid 2: mud programme interval' : 'Specification: approved mud programme interval'}</label><select id="mudInt"><option value="">${sp.how === 'depth' ? '(by report MD) ' : sp.how === 'fluid' ? `(by fluid type ${esc(md.fluid_type)}) ` : ''}${esc(sp.interval && (sp.how === 'depth' || sp.how === 'fluid') ? `${sp.interval.hole_section}${sp.interval.mud_system ? ` · ${sp.interval.mud_system}` : ''}` : '(none)')}</option>
        ${sp.intervals.map((it) => `<option value="${it.id}" ${sp.how === 'interval' && sp.interval && sp.interval.id === it.id ? 'selected' : ''}>${esc(it.hole_section)}${it.mud_system ? ` · ${esc(it.mud_system)}` : ''} (${esc(fmtQ(it.start_md_m, 'depth', 0))} to ${esc(fmtQ(it.end_md_m, 'depth', 0))})</option>`).join('')}</select></div>
        <span class="muted">Mud programme revision ${esc(sp.programme.revision_no)} · ${pill(sp.programme.status)}${sp.programme.status !== 'Approved' ? ' not approved yet' : ''}${sp.interval ? '' : cb.fluidNo === 2 ? ` · no interval of the programme is for ${esc(md.fluid_type)}: pick the one to check Fluid 2 against` : ' · no interval holds the report MD: pick one'}</span>`
      : cb.fluidNo === 2 ? '' : '<div class="notice">No mud programme for this well yet (Well programme → Approved mud programme): type the specification in the table to compare the checks with it.</div>'}</div>
    <div class="toolbar" style="margin:8px 0"><button class="btn sm" id="addMc" ${n >= MudCalc.MAX_CHECKS ? 'disabled' : ''}>+ Add check</button>
      <span class="muted">${n} of ${MudCalc.MAX_CHECKS} checks · grey rows are calculated · <span class="spec-key spec-ok">in spec</span> <span class="spec-key spec-high">out of spec</span> · Specification: from the mud programme, type over it to change it on this report and the next ones (blue = changed, ↺ = back to the programme)</span></div>
    <div class="checks"><table class="edit" id="mudT"><thead><tr><th class="prop">Property</th><th class="num">Specification</th>${md.checks.map((_, i) => `<th class="num">Check ${i + 1}${n > 1 ? ` <button class="x" data-rmc="${i}" title="Remove check">×</button>` : ''}</th>`).join('')}</tr></thead>
      <tbody><tr class="spec-status"><td class="prop"><b>Specification status</b></td><td></td>${md.checks.map((_, i) => `<td class="num" data-ss="${i}">${statusCell(i)}</td>`).join('')}</tr>
      ${rows.map((r) => {
        if (Array.isArray(r)) return `<tr class="group"><td class="prop" colspan="${n + 2}">${esc(r[0])}</td></tr>`;
        const u = unitOf(r);
        const label = `${esc(r.l)}${u ? ` <span class="u">(${esc(u)})</span>` : ''}`;
        const specTd = specCell(r);
        const td = (i, inner, extra = '') => { const c0 = cellCls(r, i); return `<td class="${extra} ${c0}" data-sk="${esc(keyOf(r))}" data-ci="${i}" title="${c0 ? cellTitle[c0] : ''}">${inner}</td>`; };
        if (r.c) return `<tr><td class="prop">${label}</td>${specTd}${md.checks.map((_, i) => td(i, `<input readonly tabindex="-1" data-cc="${i}" data-cr="${r.c}" value="${esc(calcVal(r, cb.getCheck().calc[i]))}">`, 'calc')).join('')}</tr>`;
        return `<tr><td class="prop">${label}</td>${specTd}${md.checks.map((c, i) => td(i, `<input data-mc="${i}" data-mk="${r.k}" ${r.text ? '' : 'type="number" step="any"'} ${r.list ? `list="${r.list}"` : ''} value="${esc(inVal(r, c))}">`)).join('')}</tr>`;
      }).join('')}
      <tr class="group"><td class="prop" colspan="${n + 2}">Additional properties</td></tr>
      ${md.extra.map((x, j) => `<tr class="mud-extra"><td class="prop"><div style="display:flex;gap:4px;align-items:center"><input data-xi="${j}" data-xf="name" placeholder="Property" value="${esc(x.name || '')}" style="min-width:150px"><input data-xi="${j}" data-xf="unit" placeholder="unit" value="${esc(x.unit || '')}" style="width:70px"><button class="x" data-xrm="${j}" title="Remove this property">×</button></div></td><td></td>
        ${md.checks.map((_, i) => `<td><input data-xi="${j}" data-xc="${i}" value="${esc((x.values || [])[i] ?? '')}"></td>`).join('')}</tr>`).join('')}
      <tr><td class="prop" colspan="${n + 2}"><button class="btn sm" id="addMx" type="button">+ Add property</button> <span class="muted small">any other test of the day (name, unit and a value per check); carried to the next report</span></td></tr></tbody></table></div>
    <datalist id="dlMudSrc">${MUD_SOURCES.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
    <h3>Rheological models</h3><div id="mudModels"></div>
    <div class="toolbar" style="margin-top:8px"><span class="muted">Chart of check</span><select id="mudChartSel" style="width:auto">${md.checks.map((_, i) => `<option value="${i}">${i + 1}</option>`).join('')}</select></div>
    <div id="mudChart"></div>
    <ul class="hint" style="line-height:1.6">
      <li>${S.clFactor ? `All chlorides are taken as ${esc(S.short)} (${S.clFactor} × Cl⁻, API RP ${md.fluid_type === 'WBM' ? '13B-1' : '13B-2'}); brine density from the API RP 13B-2 ${esc(S.short)} table.` : 'Sodium formate has no chloride titration: enter its %wt and the brine SG measured on the filtrate or the retort water.'}</li>
      <li>Corrected solids, average solids density and the LGS / HGS split come from a material balance of the mud weight, the retort and the brine (API RP 13B). They stay blank until the inputs they need are entered.</li>
      <li>LGS correction for CaCO3 (optional, tick it above): the solids balance counts calcium carbonate as low gravity solids. With the CaCO3 concentration of each check, CaCO3 (%vol) = [CaCO3 ppb ÷ (CaCO3 SG × 350)] × 100 and the corrected operational LGS = LGS − CaCO3 (%vol). Choose whether you correct the LGS percentage or the LGS value: type the corrected figure for a check, or leave it blank to use LGS − CaCO3; the other figure follows with the LGS SG (LGS ${esc(ul('concentration'))} from 10 × LGS SG × %vol). When ticked, the LGS rows of GENERATE DMR, the LGS of the specification check and the End of Well recap use the corrected LGS, and the DMR shows the LGS before the correction on a row of its own. Not ticked, the LGS stays as the solids analysis gives it. The option carries to the next report.</li>
      <li>Power law (API RP 13D): pipe n = 3.32 log(θ600/θ300), K = 5.11 θ600 / 1022ⁿ; annulus n = 0.657 log(θ100/θ3), K = 5.11 θ100 / 170.2ⁿ. Herschel-Bulkley: τy = 2θ3 − θ6, n = 3.32 log((θ600 − τy)/(θ300 − τy)), K = (θ300 − τy)/511ⁿ. Fit = RMS difference between the model and the dial readings.</li>
    </ul>`;
  const refresh = () => {
    const calc = cb.getCheck().calc;
    $$('[data-cc]', body).forEach((el) => { const r = rows.find((x) => x.c === el.dataset.cr); el.value = calcVal(r, calc[Number(el.dataset.cc)]); });
    $$('#mudT td[data-sk]', body).forEach((td) => {
      const r = rows.find((x) => !Array.isArray(x) && keyOf(x) === td.dataset.sk);
      const c0 = cellCls(r, Number(td.dataset.ci));
      td.classList.remove('spec-ok', 'spec-low', 'spec-high'); if (c0) td.classList.add(c0);
      td.title = c0 ? cellTitle[c0] : '';
    });
    $$('[data-ss]', body).forEach((td) => { td.innerHTML = statusCell(Number(td.dataset.ss)); });
    drawModels();
  };
  const drawModels = () => {
    const calc = cb.getCheck().calc;
    const f = (v, q, d) => (v === null || v === undefined ? '' : q ? dv(v, q, d) : Number(v).toFixed(d ?? 3));
    const M = [
      ['bingham', [['PV', (m) => f(m.pv_cp, 'viscosity', 1), ul('viscosity')], ['YP', (m) => f(m.yp_pa, 'stress', 1), ul('stress')]]],
      ['powerlaw', [['n pipe (600/300)', (m) => f(m.n_pipe)], ['K pipe', (m) => f(m.k_pipe, 'consistency'), ul('consistency')], ['n annulus (100/3)', (m) => f(m.n_ann)], ['K annulus', (m) => f(m.k_ann, 'consistency'), ul('consistency')]]],
      ['hb', [['τy', (m) => f(m.tau_y_pa, 'stress', 1), ul('stress')], ['n', (m) => f(m.n)], ['K', (m) => f(m.k, 'consistency'), ul('consistency')]]],
    ];
    $('#mudModels').innerHTML = `<div class="checks"><table class="data compact"><thead><tr><th>Model</th><th>Parameter</th>${md.checks.map((_, i) => `<th class="num">Check ${i + 1}</th>`).join('')}</tr></thead><tbody>
      ${M.map(([k, ps]) => [...ps, ['Fit (RMS, dial units)', (m) => (m.rms === null ? '' : m.rms.toFixed(2))]].map(([p, fn, u], j) => `<tr class="${k === md.rheo_model ? 'sel-model' : ''}">${j === 0 ? `<td rowspan="${ps.length + 1}"><b>${esc(MudCalc.MODELS[k])}</b>${k === md.rheo_model ? ' <span class="tag">used in the report</span>' : ''}</td>` : ''}<td>${esc(p)}${u ? ` <span class="u">(${esc(u)})</span>` : ''}</td>
        ${calc.map((x) => `<td class="num">${x && x.models[k] ? esc(fn(x.models[k])) : ''}</td>`).join('')}</tr>`).join('')).join('')}
      <tr><td colspan="2"><b>Best fit</b></td>${calc.map((x) => `<td class="num">${x && x.models.best ? esc(MudCalc.MODELS[x.models.best]) : ''}</td>`).join('')}</tr>
      </tbody></table></div>`;
    $('#mudChart').innerHTML = rheoChart(md.checks[Number($('#mudChartSel').value) || 0], calc[Number($('#mudChartSel').value) || 0], md.rheo_model);
  };
  $$('[data-ms]', body).forEach((el) => {
    el.onchange = () => {
      const k = el.dataset.ms;
      md[k] = el.tagName === 'SELECT' ? el.value : (el.value === '' ? null : Number(el.value));
      if (k === 'fluid_type' && (md.base_sg === null || md.base_sg === undefined)) md.base_sg = MudCalc.DEFAULTS.base_sg[md.fluid_type];
      // Water based mud: chlorides are taken as sodium chloride; the salt choice is not shown.
      if (k === 'fluid_type' && md.fluid_type === 'WBM') md.salt_type = 'NaCl';
      const redraw = el.tagName === 'SELECT' || k === 'caco3_sg';
      cb.changed(redraw);
      if (!redraw) refresh();
    };
  });
  $('#mudCaco3').onchange = (e) => {
    md.caco3_on = e.target.checked;
    if (md.caco3_on && (md.caco3_sg === null || md.caco3_sg === undefined)) md.caco3_sg = MudCalc.DEFAULTS.caco3_sg;
    cb.changed(true);
  };
  $('#mudT').addEventListener('input', (e) => {
    const el = e.target;
    if (!el.dataset.mk) return;
    const r = rows.find((x) => x.k === el.dataset.mk);
    const c = md.checks[Number(el.dataset.mc)];
    c[r.k] = r.text ? el.value : r.q ? cv(el.value, r.q) : (el.value === '' ? null : Number(el.value));
    cb.changed(false);
    refresh();
  });
  // A specification typed over the one of the programme (kept for this interval).
  const setSpec = (k, v) => {
    const ik = MudCalc.specKey(sp && sp.interval);
    md.spec_edits = md.spec_edits || {}; const e = md.spec_edits[ik] || (md.spec_edits[ik] = {});
    if (v === undefined) delete e[k]; else e[k] = v;
    if (!Object.keys(e).length) delete md.spec_edits[ik];
    cb.changed(true);
  };
  $$('[data-spec]', body).forEach((el) => {
    // Typing here is saved with the report; the figure is read when the cell is left.
    el.onchange = () => {
      const r = rows.find((x) => !Array.isArray(x) && keyOf(x) === el.dataset.spec); const k = specKey(r);
      const P = sp && sp.programme_limits && sp.programme_limits[k];
      const t = el.value.trim();
      if (t === (P ? limText(r, P) : '')) { setSpec(k); return; }
      if (k === 'ratio') {
        if (t && !MudCalc.owrRange(t)) { toast('Oil ratio: type it as 80/20, or a range as 75/25 - 85/15.', true); el.value = limText(r); return; }
        setSpec(k, { text: t }); return;
      }
      const v = MudCalc.parseSpec(t, k);
      if (v && v.error) { toast(`${r.l}: ${v.error}.`, true); el.value = limText(r); return; }
      const c = (x) => (x === null ? null : r.q ? cv(x, r.q) : x);
      setSpec(k, v ? { min: c(v.min), max: c(v.max) } : { min: null, max: null });
    };
    el.onkeydown = (e) => { if (e.key === 'Enter') el.blur(); };
  });
  $$('[data-specrm]', body).forEach((b) => { b.onclick = () => setSpec(specKey(rows.find((x) => !Array.isArray(x) && keyOf(x) === b.dataset.specrm))); });
  $$('[data-rmc]', body).forEach((b) => { b.onclick = () => { if (!askDelete(`mud check ${Number(b.dataset.rmc) + 1} from this report`)) return; const ci = Number(b.dataset.rmc); md.checks.splice(ci, 1); md.extra.forEach((x) => { if (x.values) x.values.splice(ci, 1); }); cb.changed(true); }; });
  // Additional properties: name, unit and the values of each check.
  $$('[data-xi]', body).forEach((el) => { el.addEventListener('input', () => {
    const x = md.extra[Number(el.dataset.xi)];
    if (el.dataset.xf) x[el.dataset.xf] = el.value; else { x.values = x.values || []; x.values[Number(el.dataset.xc)] = el.value === '' ? null : el.value; }
    cb.changed(false);
  }); });
  $$('[data-xrm]', body).forEach((b) => { b.onclick = () => { md.extra.splice(Number(b.dataset.xrm), 1); cb.changed(true); }; });
  $('#addMx').onclick = () => { md.extra.push({ name: '', unit: '', values: [] }); cb.changed(true); setTimeout(() => { const ins = $$('#mudT [data-xf="name"]', body); if (ins.length) ins[ins.length - 1].focus(); }, 50); };
  $('#addMc').onclick = () => {
    if (md.checks.length >= MudCalc.MAX_CHECKS) return;
    const last = md.checks[md.checks.length - 1] || {};
    md.checks.push({ source: last.source || null, ...(md.caco3_on && last.caco3 !== undefined && last.caco3 !== null ? { caco3: last.caco3 } : {}) });
    cb.changed(true);
  };
  $('#mudChartSel').onchange = drawModels;
  if ($('#mudInt')) $('#mudInt').onchange = (e) => cb.setInterval(e.target.value || null);
  drawModels();
}

// Dial readings against shear rate with the three model curves (selected model drawn solid).
function rheoChart(c, x, model) {
  if (!c || !x) return '';
  const pts = MudCalc.SPEEDS.filter((s) => c[`r${s}`] !== null && c[`r${s}`] !== undefined && c[`r${s}`] !== '').map((s) => [s * MudCalc.RPM_TO_RATE, Number(c[`r${s}`])]);
  if (pts.length < 2) return '<div class="empty">Enter the dial readings to see the models.</div>';
  const m = x.models; const LB = MudCalc.LB100FT2;
  const curves = [
    ['bingham', 'var(--info)', m.bingham && ((g) => m.bingham.yp_pa / LB + m.bingham.pv_cp * g / 511)],
    ['powerlaw', 'var(--warn)', m.powerlaw && ((g) => (m.powerlaw.k_pipe / 0.1) * g ** m.powerlaw.n_pipe / 5.11)],
    ['hb', 'var(--accent)', m.hb && ((g) => m.hb.tau_y_pa / LB + (m.hb.k / LB) * g ** m.hb.n)],
  ].filter((k) => k[2]);
  const W = 560; const H = 260; const pl = 44; const pr = 12; const pt = 12; const pb = 36;
  const xMax = 1100;
  const yTop = Math.max(...pts.map((p) => p[1])) * 1.12 || 10;
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200].find((s) => yTop / s <= 6) || 500;
  const X = (g) => pl + (W - pl - pr) * g / xMax; const Y = (v) => H - pb - (H - pt - pb) * Math.min(Math.max(v, 0), yTop) / yTop;
  const grid = [];
  for (let v = 0; v <= yTop; v += step) grid.push(`<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)"/><text x="${pl - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="10" fill="var(--muted)">${v}</text>`);
  for (let g = 0; g <= 1000; g += 200) grid.push(`<text x="${X(g)}" y="${H - pb + 14}" text-anchor="middle" font-size="10" fill="var(--muted)">${g}</text>`);
  const path = (fn) => Array.from({ length: 61 }, (_, i) => { const g = Math.max(0.5, 1022 * i / 60); return `${i ? 'L' : 'M'}${X(g).toFixed(1)},${Y(fn(g)).toFixed(1)}`; }).join('');
  const legend = curves.map(([k, col], i) => `<g transform="translate(${pl + 10 + i * 150},${pt + 4})"><line x1="0" x2="18" y1="0" y2="0" stroke="${col}" stroke-width="${k === model ? 3 : 1.5}" ${k === model ? '' : 'stroke-dasharray="4 3"'}/><text x="24" y="4" font-size="11" fill="var(--ink)">${esc(MudCalc.MODELS[k])}</text></g>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:${W}px;height:auto" role="img" aria-label="Dial readings and rheological models">
    ${grid.join('')}<line x1="${pl}" x2="${pl}" y1="${pt}" y2="${H - pb}" stroke="var(--line)"/><line x1="${pl}" x2="${W - pr}" y1="${H - pb}" y2="${H - pb}" stroke="var(--line)"/>
    ${curves.map(([k, col, fn]) => `<path d="${path(fn)}" fill="none" stroke="${col}" stroke-width="${k === model ? 3 : 1.5}" ${k === model ? '' : 'stroke-dasharray="4 3"'}/>`).join('')}
    ${pts.map(([g, v]) => `<circle cx="${X(g)}" cy="${Y(v)}" r="4" fill="var(--panel)" stroke="var(--ink)" stroke-width="1.5"/>`).join('')}
    ${legend}
    <text x="${(pl + W - pr) / 2}" y="${H - 4}" text-anchor="middle" font-size="11" fill="var(--muted)">Shear rate (1/s)</text>
    <text x="12" y="${(pt + H - pb) / 2}" text-anchor="middle" font-size="11" fill="var(--muted)" transform="rotate(-90 12 ${(pt + H - pb) / 2})">Dial reading</text></svg>`;
}
