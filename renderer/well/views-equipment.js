'use strict';
/* global api, S1, s1view, can, $, $$, esc, blank, toast, call, go, wellHeader, pill, tag, dv, dn, cv, uu, ul, uh, opt, kpi, pct,
   fields, readFields, openModal, dataTable, Units */
// Steps 7 to 9: mud pits, mud pumps, solids control equipment.

const quiet = async (m, ...a) => { try { return await api.db(m, ...a); } catch (e) { return { error: e.message }; } };
const vol = (v, d) => (blank(v) ? '–' : `${dv(v, 'volume', d)} <span class="u">${esc(ul('volume'))}</span>`);

// ---------- 7. Mud pits ----------
function pitFields(o) {
  return [
    { k: 'pit_code', label: 'Pit ID', req: true }, { k: 'name', label: 'Pit name', req: true },
    { k: 'pit_type', label: 'Pit type', type: 'select', options: o.types, req: true },
    { k: 'role', label: 'Role', type: 'select', options: o.roles || ROLES, req: true, help: 'Active: circulated with the mud system. Reserve: mud kept aside. Storage: other fluids kept on location.' },
    { k: 'shape', label: 'Shape', type: 'select', options: o.shapes, req: true },
    { k: 'length_m', label: 'Length', type: 'number', q: 'dimension' }, { k: 'width_m', label: 'Width', type: 'number', q: 'dimension' },
    { k: 'height_m', label: 'Height', type: 'number', q: 'dimension' }, { k: 'diameter_m', label: 'Diameter', type: 'number', q: 'dimension' },
    { k: 'calc', label: 'Calculated capacity', type: 'calc' },
    { k: 'rated_capacity_m3', label: 'Manufacturer capacity', type: 'number', q: 'volume', help: 'Used instead of the calculated value when given.' },
    { k: 'working_capacity_m3', label: 'Working capacity', type: 'number', q: 'volume' }, { k: 'dead_volume_m3', label: 'Dead volume', type: 'number', q: 'volume' },
    { k: 'initial_volume_m3', label: 'Initial volume', type: 'number', q: 'volume' },
    { k: 'status', label: 'Status', type: 'select', options: o.statuses, req: true },
    { k: 'fluid_type_id', label: 'Fluid type', type: 'select', options: (o.fluids || []).map((t) => [t.id, t.name]), help: 'Sets the pit colour. Change the colours under Fluid colours.' },
    { k: 'own_color', label: 'Use its own colour', type: 'check' },
    { k: 'color', label: 'Pit colour', type: 'color' },
  ];
}
const DEFAULT_PIT_COLOR = '#9ab8b0';
const ROLES = ['Active', 'Reserve', 'Storage'];
// Role a pit type usually has (Active and Suction pits circulate; Storage holds other fluids).
const roleOfType = (t) => (['Active', 'Suction', 'Intermediate', 'Settling', 'Sand trap', 'Degasser', 'Desander', 'Desilter', 'Trip tank'].includes(t) ? 'Active' : t === 'Storage' ? 'Storage' : 'Reserve');
const roleTag = (r) => `<span class="tag role-${slug(r || 'Reserve')}">${esc(r || 'Reserve')}</span>`;
// Colour shown for a pit: its own colour, otherwise its fluid type's colour.
const pitColor = (p) => p.display_color || DEFAULT_PIT_COLOR;
const SHAPE_DIMS = { Square: ['length_m', 'width_m', 'height_m'], Rectangular: ['length_m', 'width_m', 'height_m'], 'Vertical Cylindrical': ['diameter_m', 'height_m'], 'Horizontal Cylindrical': ['diameter_m', 'length_m'] };

function pitDialog(p, data, reload) {
  const m = openModal({
    title: p.id ? `${p.pit_code} · ${p.name}` : 'New mud pit', size: 'medium',
    body: `<div class="formrow" id="pf">${fields(pitFields(data.options), { pit_type: 'Active', role: p.role || roleOfType(p.pit_type || 'Active'), shape: 'Rectangular', status: 'Active', pit_code: data.next_code, ...p })}</div>
      <p class="hint" id="pitHint"></p>`,
    buttons: [{ label: 'Cancel' }, { label: 'Save pit', cls: 'primary', onClick: async (mm) => {
      const { own_color: own, ...v } = readFields($('#pf', mm.body));
      await call('savePit', S1.wellId, { ...v, color: own ? v.color : null, id: p.id || null, row_version: p.row_version }); toast('Pit saved'); reload();
    } }],
  });
  const form = $('#pf', m.body);
  // A new pit takes the usual role of its type until the role is picked by hand.
  let roleTouched = !!p.id;
  $('[data-k="role"]', form).addEventListener('change', () => { roleTouched = true; });
  $('[data-k="pit_type"]', form).addEventListener('change', (e) => { if (!roleTouched) $('[data-k="role"]', form).value = roleOfType(e.target.value); });
  const fluidColor = () => { const t = (data.options.fluids || []).find((x) => String(x.id) === $('[data-k="fluid_type_id"]', form).value); return t ? t.color : DEFAULT_PIT_COLOR; };
  $('[data-k="own_color"]', form).checked = !!p.color;
  $('[data-k="color"]', form).value = p.color || fluidColor();
  const update = async () => {
    const v = readFields(form);
    const own = $('[data-k="own_color"]', form).checked;
    if (!own) $('[data-k="color"]', form).value = fluidColor();
    $('[data-k="color"]', form).disabled = !own;
    const dims = SHAPE_DIMS[v.shape] || [];
    for (const k of ['length_m', 'width_m', 'height_m', 'diameter_m']) $(`[data-field="${k}"]`, form).classList.toggle('hidden', !dims.includes(k));
    if (v.shape === 'Square') { const w = $('[data-k="width_m"]', form); w.value = $('[data-k="length_m"]', form).value; w.disabled = true; } else $('[data-k="width_m"]', form).disabled = false;
    $('#pitHint', m.body).textContent = { Square: 'V = L × W × H', Rectangular: 'V = L × W × H', 'Vertical Cylindrical': 'V = π/4 × D² × H', 'Horizontal Cylindrical': 'V = π/4 × D² × L (full tank)' }[v.shape] || '';
    const c = await quiet('previewPitCapacity', readFields(form));
    $('[data-calc="calc"]', form).innerHTML = typeof c === 'number' ? `${dv(c, 'volume', 2)} ${esc(ul('volume'))}` : '–';
  };
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  update();
}

// Colour per fluid type; every pit holding that fluid takes the colour (unless it has its own).
function fluidColoursDialog(types, reload) {
  const row = (t) => `<tr data-id="${t.id || ''}"><td><input data-f="name" value="${esc(t.name || '')}" placeholder="Fluid type"></td>
    <td><input data-f="code" value="${esc(t.code || '')}" style="width:70px" placeholder="Code"></td>
    <td><input data-f="color" type="color" value="${esc(t.color || DEFAULT_PIT_COLOR)}" style="width:60px;padding:0"></td>
    <td><input data-f="active" type="checkbox" style="width:auto" ${t.active === 0 ? '' : 'checked'}></td></tr>`;
  const m = openModal({
    title: 'Fluid colours', size: 'medium',
    body: `<p class="hint">Pick the colour for each fluid type. Pits take the colour of the fluid they hold.</p>
      <table class="edit compact" id="ftab"><thead><tr><th>Fluid type</th><th>Code</th><th>Colour</th><th>In use</th></tr></thead><tbody>${types.map(row).join('')}</tbody></table>
      <button class="btn sm" id="ftAdd" style="margin-top:6px">+ Add fluid type</button>`,
    buttons: [{ label: 'Cancel' }, { label: 'Save colours', cls: 'primary', onClick: async (mm) => {
      for (const tr of $$('#ftab tbody tr', mm.body)) {
        const v = Object.fromEntries($$('[data-f]', tr).map((el) => [el.dataset.f, el.type === 'checkbox' ? el.checked : el.value.trim()]));
        if (!v.name) continue;
        await call('saveFluidType', { ...v, id: tr.dataset.id ? Number(tr.dataset.id) : null });
      }
      toast('Fluid colours saved'); reload();
    } }],
  });
  $('#ftAdd', m.body).onclick = () => $('#ftab tbody', m.body).insertAdjacentHTML('beforeend', row({ color: DEFAULT_PIT_COLOR }));
}

// ---------- pit layout import ----------
// A pit layout in the rig's own format is read into a table of pits; the user checks and corrects every row (name,
// role, type, capacity, dimensions) before anything is saved. Pits with the same name as a configured pit update it.
const LAYOUT_ACCEPT = '.pdf,.docx,.xlsx,.xlsm,.csv,.png,.jpg,.jpeg';
function pitImportDialog(data, reload) {
  let res = null;
  const m = openModal({ title: 'Import pit layout', body: '<div id="pli"></div>', buttons: [] });
  const box = $('#pli', m.body);
  const foot = (html) => { m.foot.innerHTML = html; };
  function step1(error) {
    box.innerHTML = `<p class="hint" style="margin-top:0">Choose the rig's pit layout. The pits, their capacities and dimensions are read from it and shown here for checking; nothing is saved until you click Save.</p>
      <div class="dropzone" id="pldz"><div style="font-size:28px">⇪</div><b>Drop the pit layout here</b> or click to choose it
        <div class="hint">PDF (a drawing, or a scanned page: read by OCR), Word (.docx), Excel (.xlsx) or a picture (.png, .jpg). Old .doc and .xls files: save them as .docx or .xlsx first.</div></div>
      <input type="file" id="plfi" accept="${LAYOUT_ACCEPT}" class="hidden">
      ${error ? `<div class="notice warn" style="margin-top:10px">${esc(error)}</div>` : ''}`;
    foot('<button class="btn" data-x>Cancel</button>');
    $('[data-x]', m.foot).onclick = m.close;
    const dz = $('#pldz', box); const fi = $('#plfi', box);
    dz.onclick = () => fi.click();
    dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('over'); };
    dz.ondragleave = () => dz.classList.remove('over');
    dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove('over'); if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]); };
    fi.onchange = () => { if (fi.files[0]) load(fi.files[0]); };
  }
  async function load(file) {
    $('#pldz', box).innerHTML = `<b>Reading ${esc(file.name)}…</b><div class="hint">${/\.(pdf|png|jpe?g)$/i.test(file.name) ? 'A scanned page or picture is read by OCR: this can take up to a minute.' : 'Finding the pits in the layout.'}</div>`;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      res = await api.db('extractPitLayout', S1.wellId, { name: file.name, bytes });
      if (!res.pits.length) { step1(`No pits were recognised in ${file.name}. ${res.notes.join(' ')}`); return; }
      res.rows = res.pits.map((p) => ({ ...p }));
      step2();
    } catch (err) { step1(err.message); }
  }
  // Shown rounded: the layout's 120 bbl reads 120, not 119.999998 after the trip through m³.
  const rn = (v, q) => (blank(v) ? '' : Math.round(Number(dn(v, q)) * 1000) / 1000);
  const capIn = (r) => rn(r.rated_capacity_m3, 'volume');
  function totals() {
    const sel = res.rows.filter((r) => r.include);
    const by = Object.fromEntries(ROLES.map((ro) => [ro, sel.filter((r) => r.role === ro)]));
    const cap = (xs) => xs.reduce((a, r) => a + (Number(r.rated_capacity_m3) || 0), 0);
    const stated = (k, xs) => {
      const s = (res.stated || {})[k];
      if (blank(s)) return '';
      const ok = Math.abs(s - cap(xs)) <= Math.max(0.05, s * 0.005);
      return ` <span class="${ok ? 'ok' : 'bad'}" title="Total written on the layout">layout says ${dv(s, 'volume', 0)} ${esc(ul('volume'))} ${ok ? '✓' : '≠'}</span>`;
    };
    return `<b>${sel.length}</b> of ${res.rows.length} pits selected ·
      ${ROLES.map((ro) => `${roleTag(ro)} ${by[ro].length} pits, ${dv(cap(by[ro]), 'volume', 1)} ${esc(ul('volume'))}${stated(ro.toLowerCase(), by[ro])}`).join(' · ')}
      · Total ${dv(cap(sel), 'volume', 1)} ${esc(ul('volume'))}${stated('total', sel)}`;
  }
  function step2() {
    const o = data.options;
    const row = (r, i) => `<tr data-i="${i}" class="${r.include ? '' : 'off'}">
      <td><input type="checkbox" data-f="include" style="width:auto" ${r.include ? 'checked' : ''}></td>
      <td><input data-f="name" value="${esc(r.name)}" style="min-width:150px"></td>
      <td><select data-f="role" style="min-width:96px">${opt(ROLES, r.role)}</select></td>
      <td><select data-f="pit_type" style="min-width:120px">${opt(o.types, r.pit_type)}</select></td>
      <td><input data-f="rated_capacity_m3" data-q="volume" type="number" step="any" value="${esc(capIn(r))}" style="width:90px"></td>
      ${['length_m', 'width_m', 'height_m'].map((k) => `<td><input data-f="${k}" data-q="dimension" type="number" step="any" value="${esc(rn(r[k], 'dimension'))}" style="width:70px"></td>`).join('')}
      <td class="muted small">${esc([r.bbl_per_ft !== null ? `${r.bbl_per_ft} bbl/ft` : '', r.bbl_per_in !== null ? `${r.bbl_per_in} bbl/in` : ''].filter(Boolean).join(' · '))}</td>
      <td class="small">${r.match_code ? `<span class="tag" title="A configured pit has this name: it is updated">updates ${esc(r.match_code)}</span>` : '<span class="muted">new</span>'}</td>
      <td class="small">${r.warnings.length ? `<span class="warn">${esc(r.warnings.join(' '))}</span>` : ''}</td></tr>`;
    box.innerHTML = `<div class="toolbar" style="gap:10px;margin-bottom:8px"><b>${esc(res.file)}</b><span class="hint">Check each pit against the layout. Untick what is not a mud pit; set the role of each pit.</span></div>
      ${res.notes.length ? `<div class="notice info">${res.notes.map((n) => esc(n)).join('<br>')}</div>` : ''}
      <div class="toolbar" style="gap:8px;margin-bottom:6px"><label style="display:flex;gap:6px;align-items:center;margin:0"><input type="checkbox" id="plAll" style="width:auto" checked> All</label>
        <span class="spacer"></span><span class="hint">Role for the ticked pits:</span>${ROLES.map((ro) => `<button class="btn sm" data-setrole="${ro}">${ro}</button>`).join('')}
        <button class="btn sm" id="plAdd">+ Add a row</button></div>
      <div style="overflow:auto;max-height:52vh"><table class="edit compact" id="pltab"><thead><tr><th></th><th>Pit name</th><th>Role</th><th>Type</th>
        <th>${uh('Capacity', 'volume')}</th><th>${uh('L', 'dimension')}</th><th>${uh('W', 'dimension')}</th><th>${uh('H', 'dimension')}</th><th>Strapping</th><th>Pit</th><th>Check</th></tr></thead>
        <tbody>${res.rows.map(row).join('')}</tbody></table></div>
      <div class="hint" id="plTot" style="margin-top:8px">${totals()}</div>
      <p class="hint">Each capacity is saved as the pit capacity, and a new pit's working capacity starts equal to it. Dimensions are optional. Dead and initial volumes, fluid and colour are set on each pit afterwards.</p>`;
    foot('<button class="btn" data-back>Choose another file</button><span class="spacer"></span><button class="btn" data-x>Cancel</button><button class="btn primary" data-save>Save pits</button>');
    $('[data-x]', m.foot).onclick = m.close;
    $('[data-back]', m.foot).onclick = () => step1();
    const read = (tr) => {
      const r = res.rows[Number(tr.dataset.i)];
      for (const el of $$('[data-f]', tr)) {
        const k = el.dataset.f;
        if (el.type === 'checkbox') r[k] = el.checked;
        else if (el.dataset.q) r[k] = cv(el.value, el.dataset.q);
        else r[k] = el.value;
      }
      tr.classList.toggle('off', !r.include);
    };
    const refresh = () => { $('#plTot', box).innerHTML = totals(); const n = res.rows.filter((r) => r.include).length; $('[data-save]', m.foot).textContent = `Save ${n} pit${n === 1 ? '' : 's'}`; };
    const tab = $('#pltab', box);
    tab.addEventListener('input', (e) => { const tr = e.target.closest('tr[data-i]'); if (tr) { read(tr); refresh(); } });
    tab.addEventListener('change', (e) => {
      const tr = e.target.closest('tr[data-i]'); if (!tr) return;
      // A new type brings its usual role.
      if (e.target.dataset.f === 'pit_type') $('[data-f="role"]', tr).value = roleOfType(e.target.value);
      read(tr); refresh();
    });
    $('#plAll', box).onchange = (e) => { $$('tr[data-i] [data-f="include"]', tab).forEach((c) => { c.checked = e.target.checked; read(c.closest('tr')); }); refresh(); };
    $$('[data-setrole]', box).forEach((b) => { b.onclick = () => { $$('tr[data-i]', tab).forEach((tr) => { if ($('[data-f="include"]', tr).checked) { $('[data-f="role"]', tr).value = b.dataset.setrole; read(tr); } }); refresh(); }; });
    $('#plAdd', box).onclick = () => {
      res.rows.push({ include: true, name: '', role: 'Reserve', pit_type: 'Reserve', rated_capacity_m3: null, length_m: null, width_m: null, height_m: null, bbl_per_ft: null, bbl_per_in: null, warnings: [], match_id: null });
      tab.querySelector('tbody').insertAdjacentHTML('beforeend', row(res.rows[res.rows.length - 1], res.rows.length - 1));
      refresh();
    };
    $('[data-save]', m.foot).onclick = async () => {
      const rows = res.rows.filter((r) => r.include);
      if (!rows.length) { toast('Tick at least one pit to save.', true); return; }
      const unnamed = rows.findIndex((r) => !String(r.name || '').trim());
      if (unnamed >= 0) { toast('Every ticked pit needs a name.', true); return; }
      try {
        const out = await call('importPits', S1.wellId, rows.map((r) => ({ name: r.name.trim(), role: r.role, pit_type: r.pit_type, rated_capacity_m3: r.rated_capacity_m3, length_m: r.length_m, width_m: r.width_m, height_m: r.height_m, match_id: r.match_id })));
        toast(`${out.added} pit${out.added === 1 ? '' : 's'} added${out.updated ? `, ${out.updated} updated` : ''}`);
        m.close(); reload();
      } catch (err) { /* call() shows the message */ }
    };
    refresh();
  }
  step1();
}

s1view('s1-pits', async () => {
  const h = await wellHeader('Mud pit configuration', 'Well management · Step 7', 's1-pits');
  if (!h) return;
  const data = await call('listPits', S1.wellId);
  const t = data.totals;
  const reload = () => go('s1-pits');
  const maxCap = Math.max(1, ...data.pits.map((p) => p.capacity_m3 || 0));
  h.body.innerHTML = `
    <div class="kpis">${kpi('Pits', t.pits)}${kpi('Total system capacity', vol(t.system_capacity_m3, 1), 'pits in service')}${kpi('Working capacity', vol(t.working_capacity_m3, 1))}
      ${kpi('Dead volume', vol(t.dead_volume_m3, 1))}${kpi('Initial volume', vol(t.initial_volume_m3, 1))}${kpi('Usable volume', vol(t.usable_volume_m3, 1), 'initial above dead volume')}
      ${kpi('Available to fill', vol(t.available_volume_m3, 1), 'working minus initial')}${kpi('Active system', vol(t.active_system_m3, 1), 'initial volume in active pits')}
      ${ROLES.map((r) => kpi(`${r} pits`, vol(((t.by_role || {})[r] || {}).capacity_m3 || 0, 1), `${((t.by_role || {})[r] || {}).pits || 0} pit${((t.by_role || {})[r] || {}).pits === 1 ? '' : 's'}, capacity`)).join('')}</div>
    <div class="panel"><div class="toolbar" style="margin-bottom:4px"><h2 style="margin:0">Pit layout</h2><span class="hint">Drag pits to change their order. Fill shows the initial volume; the dashed line is the dead volume.</span><span class="spacer"></span>
      ${can('edit') ? '<button class="btn" id="fluidCols">Fluid colours</button><button class="btn" id="importPits" title="Read the pits from a pit layout: PDF (also scanned), Word, Excel or a picture">Import pit layout</button><button class="btn primary" id="addPit">+ Add pit</button>' : ''}</div>
      <div class="legend">${data.fluid_types.filter((t) => t.active).map((t) => `<span><span class="swatch" style="background:${esc(t.color)}"></span>${esc(t.name)}${t.code ? ` (${esc(t.code)})` : ''}</span>`).join('')}</div>
      ${data.pits.length ? `<div class="pitmap" id="pitmap">${data.pits.map((p) => {
    const cap = p.capacity_m3 || 0; const hgt = 40 + 80 * (cap / maxCap); const wid = /Cylindrical/.test(p.shape) ? 70 : 110;
    const fill = cap ? Math.min(100, ((p.initial_volume_m3 || 0) / cap) * 100) : 0; const dead = cap ? Math.min(100, ((p.dead_volume_m3 || 0) / cap) * 100) : 0;
    return `<div class="pit" draggable="${can('edit')}" data-id="${p.id}"><div class="nm">${esc(p.pit_code)} · ${esc(p.name)}</div>
      <div class="tank" style="height:${hgt}px;width:${wid}px;border-radius:${/Vertical/.test(p.shape) ? '6px' : /Horizontal/.test(p.shape) ? '40px' : '2px'}"><i style="height:${fill}%;background:${esc(pitColor(p))}"></i>${dead ? `<u style="bottom:${dead}%"></u>` : ''}</div>
      <div class="meta"><span class="swatch" style="background:${esc(pitColor(p))}"></span>${esc(p.fluid_type || 'No fluid type')}<br>${roleTag(p.role)} ${esc(p.pit_type)} · ${esc(p.shape)}<br>${vol(cap, 1)} ${p.capacity_basis === 'manufacturer' ? '<span class="tag approved">mfr</span>' : '<span class="tag calculated">calc</span>'}<br>${pill(p.status)}</div></div>`;
  }).join('')}</div>` : '<div class="empty">No pits yet. Add the rig\'s mud pits with their dimensions, or import the rig\'s pit layout (PDF, Word, Excel or a picture).</div>'}</div>
    <div class="panel" style="padding:0">${dataTable([
    { k: 'pit_code', label: 'ID', fmt: (r) => `<b>${esc(r.pit_code)}</b>` }, { k: 'name', label: 'Name' }, { k: 'role', label: 'Role', fmt: (r) => roleTag(r.role) }, { k: 'pit_type', label: 'Type' },
    { k: 'fluid_type', label: 'Fluid', fmt: (r) => `<span class="swatch" style="background:${esc(pitColor(r))}"></span>${esc(r.fluid_type || '')}${r.color ? ' <span class="muted">(own colour)</span>' : ''}` }, { k: 'shape', label: 'Shape' },
    { k: 'dims', label: `Dimensions (${ul('dimension')})`, fmt: (r) => (SHAPE_DIMS[r.shape] || []).map((k) => `${k[0].toUpperCase()} ${dv(r[k], 'dimension')}`).join(' · ') },
    { k: 'calc_capacity_m3', label: 'Calculated', q: 'volume', cls: 'calcval' }, { k: 'rated_capacity_m3', label: 'Manufacturer', q: 'volume' },
    { k: 'working_capacity_m3', label: 'Working', q: 'volume' }, { k: 'dead_volume_m3', label: 'Dead', q: 'volume' }, { k: 'initial_volume_m3', label: 'Initial', q: 'volume' },
    { k: 'status', label: 'Status', fmt: (r) => pill(r.status) },
  ], data.pits, { empty: 'No pits.', rowAttr: (r) => `data-row="${r.id}"`, tools: can('edit') ? (r) => `<button class="btn sm" data-edit="${r.id}">Edit</button><button class="btn sm" data-dup="${r.id}">Duplicate</button><button class="btn sm danger" data-del="${r.id}">Delete</button>` : null })}</div>`;
  const find = (id) => data.pits.find((p) => p.id === Number(id));
  if ($('#addPit')) $('#addPit').onclick = () => pitDialog({}, data, reload);
  if ($('#fluidCols')) $('#fluidCols').onclick = () => fluidColoursDialog(data.fluid_types, reload);
  if ($('#importPits')) $('#importPits').onclick = () => pitImportDialog(data, reload);
  $$('[data-edit]').forEach((b) => { b.onclick = () => pitDialog(find(b.dataset.edit), data, reload); });
  $$('.pit').forEach((el) => { el.ondblclick = () => can('edit') && pitDialog(find(el.dataset.id), data, reload); });
  $$('[data-dup]').forEach((b) => { b.onclick = () => { const { id, row_version, ...p } = find(b.dataset.dup); pitDialog({ ...p, pit_code: data.next_code, name: `${p.name} (copy)` }, data, reload); }; });
  $$('[data-del]').forEach((b) => { b.onclick = async () => { const p = find(b.dataset.del); if (!confirm(`Delete pit ${p.pit_code} ${p.name}?`)) return; await call('deletePit', p.id); toast('Pit deleted'); reload(); }; });
  // Drag and drop reorder.
  const map = $('#pitmap');
  if (map && can('edit')) {
    let dragEl = null;
    map.addEventListener('dragstart', (e) => { dragEl = e.target.closest('.pit'); dragEl.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
    map.addEventListener('dragover', (e) => { e.preventDefault(); const over = e.target.closest('.pit'); $$('.pit.drop', map).forEach((x) => x.classList.remove('drop')); if (over && over !== dragEl) over.classList.add('drop'); });
    map.addEventListener('drop', async (e) => {
      e.preventDefault();
      const over = e.target.closest('.pit');
      if (!over || !dragEl || over === dragEl) return;
      const r = over.getBoundingClientRect();
      map.insertBefore(dragEl, e.clientX > r.left + r.width / 2 ? over.nextSibling : over);
      await call('reorderPits', S1.wellId, $$('.pit', map).map((x) => Number(x.dataset.id)));
      toast('Order saved'); reload();
    });
    map.addEventListener('dragend', () => { $$('.pit', map).forEach((x) => x.classList.remove('dragging', 'drop')); });
  }
}, 's1-pits');

// ---------- 8. Mud pumps ----------
function pumpFields(o) {
  return [
    { k: 'pump_code', label: 'Pump ID', req: true }, { k: 'name', label: 'Pump name', req: true },
    { k: 'manufacturer', label: 'Manufacturer' }, { k: 'model', label: 'Model' },
    { k: 'pump_type', label: 'Pump type', type: 'select', options: o.types, req: true },
    { k: 'liner_id_mm', label: 'Liner ID', type: 'number', q: 'length', req: true }, { k: 'stroke_length_mm', label: 'Stroke length', type: 'number', q: 'length', req: true },
    { k: 'rod_diameter_mm', label: 'Piston rod diameter', type: 'number', q: 'length', help: 'Duplex pumps only.' },
    { k: 'max_spm', label: 'Maximum SPM', type: 'number' }, { k: 'spm', label: 'Operating SPM', type: 'number' },
    { k: 'vol_efficiency', label: 'Volumetric efficiency', type: 'number', unit: '%' }, { k: 'mech_efficiency', label: 'Mechanical efficiency', type: 'number', unit: '%' },
    { k: 'max_pressure_kpa', label: 'Maximum discharge pressure', type: 'number', q: 'pressure' }, { k: 'max_flow_m3min', label: 'Maximum flow rate', type: 'number', q: 'flow_rate' },
    { k: 'mfr_displacement_m3stk', label: 'Manufacturer displacement', type: 'number', q: 'displacement', help: 'Used instead of the calculated value when given.' },
    { k: 'status', label: 'Status', type: 'select', options: o.statuses, req: true },
    { k: 'in_service', label: 'In service (part of the active pump set)', type: 'check' },
  ];
}
function pumpDialog(p, data, reload) {
  const vals = { pump_type: 'Triplex', status: 'Available', in_service: true, pump_code: data.next_code, vol_efficiency: 95, mech_efficiency: 90, ...p };
  if (p.vol_efficiency) vals.vol_efficiency = Math.round(p.vol_efficiency * 1000) / 10;
  if (p.mech_efficiency) vals.mech_efficiency = Math.round(p.mech_efficiency * 1000) / 10;
  if (p.id) vals.in_service = !!p.in_service;
  const m = openModal({
    title: p.id ? `${p.pump_code} · ${p.name}` : 'New mud pump', size: 'medium',
    body: `<div class="formrow" id="mf">${fields(pumpFields(data.options), vals)}</div>
      <div class="panel" style="margin-top:12px;background:var(--calc)"><b>Performance</b> <span class="tag calculated">calculated</span><div id="perf" class="formrow" style="margin-top:6px"></div><div class="hint" id="eqn"></div></div>`,
    buttons: [{ label: 'Cancel' }, { label: 'Save pump', cls: 'primary', onClick: async (mm) => { await call('savePump', S1.wellId, { ...readFields($('#mf', mm.body)), id: p.id || null, row_version: p.row_version }); toast('Pump saved'); reload(); } }],
  });
  const form = $('#mf', m.body);
  const update = async () => {
    const v = readFields(form);
    const duplex = v.pump_type === 'Duplex';
    $('[data-field="rod_diameter_mm"]', form).classList.toggle('hidden', !duplex);
    $('#eqn', m.body).textContent = duplex
      ? 'Double-acting duplex: displacement per stroke = 2 × π/4 × S × (2D² − d²), D = liner ID, d = rod diameter, S = stroke.'
      : `Single-acting ${String(v.pump_type).toLowerCase()}: displacement per stroke = ${v.pump_type === 'Quintuplex' ? 5 : 3} × π/4 × D² × S.`;
    const r = await quiet('previewPump', v);
    const cell = (l, html) => `<div><label>${l}</label><div style="font-weight:600">${html}</div></div>`;
    $('#perf', m.body).innerHTML = r && !r.error
      ? cell('Calculated displacement', `${dv(r.calc_displacement_m3stk, 'displacement', 5)} ${esc(ul('displacement'))}`)
        + cell('Displacement used', `${dv(r.displacement_m3stk, 'displacement', 5)} ${esc(ul('displacement'))} <span class="tag ${r.displacement_source === 'manufacturer' ? 'approved' : 'calculated'}">${r.displacement_source}</span>`)
        + cell('Theoretical flow', `${dv(r.theoretical_flow_m3min, 'flow_rate')} ${esc(ul('flow_rate'))}`)
        + cell('Effective flow', `${dv(r.effective_flow_m3min, 'flow_rate')} ${esc(ul('flow_rate'))}`)
        + cell('Overall efficiency', pct(r.overall_efficiency, 1)) + cell('Utilisation', pct(r.utilization, 0))
      : `<div class="hint">${esc((r && r.error) || 'Enter liner ID and stroke length.')}</div>`;
  };
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  update();
}

s1view('s1-pumps', async () => {
  const h = await wellHeader('Mud pump configuration', 'Well management · Step 8', 's1-pumps');
  if (!h) return;
  const data = await call('listPumps', S1.wellId);
  const t = data.totals;
  const reload = () => go('s1-pumps');
  const fr = (v) => (blank(v) ? '–' : `${dv(v, 'flow_rate')} <span class="u">${esc(ul('flow_rate'))}</span>`);
  h.body.innerHTML = `
    <div class="kpis">${kpi('Pumps', t.pumps)}${kpi('Active pump set', t.active)}${kpi('Theoretical flow', fr(t.theoretical_flow_m3min))}${kpi('Effective flow', fr(t.effective_flow_m3min))}
      ${kpi('Maximum available flow', fr(t.max_available_flow_m3min))}${kpi('Utilisation', pct(t.utilization) || '–')}${kpi('Pressure limit', blank(t.max_pressure_kpa) ? '–' : `${dv(t.max_pressure_kpa, 'pressure', 0)} <span class="u">${esc(ul('pressure'))}</span>`, 'lowest of the active pumps')}</div>
    <div class="panel" style="padding:0"><div class="toolbar" style="padding:10px 12px 0"><h2 style="margin:0">Pumps</h2><span class="spacer"></span>${can('edit') ? '<button class="btn" id="saveOp">Save pump set and speeds</button><button class="btn primary" id="addPump">+ Add pump</button>' : ''}</div>
    ${data.pumps.length ? `<div class="scroll" style="border:0;margin-top:8px"><table class="edit compact"><thead><tr><th>In service</th><th>ID</th><th>Name</th><th>Type</th><th class="num">${uh('Liner', 'length')}</th><th class="num">${uh('Stroke', 'length')}</th>
      <th class="num">${uh('Displacement', 'displacement')}</th><th class="num">SPM</th><th class="num">Max SPM</th><th class="num">${uh('Effective flow', 'flow_rate')}</th><th class="num">Efficiency</th><th>Status</th><th></th></tr></thead><tbody>
      ${data.pumps.map((p) => `<tr data-pump="${p.id}"><td><input type="checkbox" data-k="in_service" style="width:auto" ${p.in_service ? 'checked' : ''} ${can('edit') ? '' : 'disabled'}></td><td><b>${esc(p.pump_code)}</b></td><td>${esc(p.name)}<div class="hint">${esc([p.manufacturer, p.model].filter(Boolean).join(' '))}</div></td><td>${esc(p.pump_type)}</td>
        <td class="num">${dv(p.liner_id_mm, 'length', 3)}</td><td class="num">${dv(p.stroke_length_mm, 'length', 2)}</td>
        <td class="num">${dv(p.performance.displacement_m3stk, 'displacement', 5)} <span class="tag ${p.performance.displacement_source === 'manufacturer' ? 'approved' : 'calculated'}">${p.performance.displacement_source === 'manufacturer' ? 'mfr' : 'calc'}</span></td>
        <td class="num"><input data-k="spm" type="number" step="any" value="${esc(p.spm ?? '')}" style="width:70px" ${can('edit') ? '' : 'disabled'}></td><td class="num">${esc(p.max_spm ?? '')}</td>
        <td class="num">${dv(p.performance.effective_flow_m3min, 'flow_rate')}</td><td class="num">${pct(p.vol_efficiency)} / ${pct(p.mech_efficiency)}</td><td>${pill(p.status)}</td>
        <td class="rowtools">${can('edit') ? `<button class="btn sm" data-edit="${p.id}">Edit</button><button class="btn sm" data-dup="${p.id}">Duplicate</button><button class="btn sm danger" data-del="${p.id}">Delete</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
      <div class="hint" style="padding:8px 12px">Efficiency column: volumetric / mechanical. Only available pumps that are in service count towards the totals.</div>`
    : '<div class="empty">No pumps yet.</div>'}</div>`;
  const find = (id) => data.pumps.find((p) => p.id === Number(id));
  if ($('#addPump')) $('#addPump').onclick = () => pumpDialog({}, data, reload);
  if ($('#saveOp')) $('#saveOp').onclick = async () => { await call('setPumpOperation', S1.wellId, $$('tr[data-pump]').map((tr) => ({ id: Number(tr.dataset.pump), ...readFields(tr) }))); toast('Pump set saved'); reload(); };
  $$('[data-edit]').forEach((b) => { b.onclick = () => pumpDialog(find(b.dataset.edit), data, reload); });
  $$('[data-dup]').forEach((b) => { b.onclick = () => { const { id, row_version, ...p } = find(b.dataset.dup); pumpDialog({ ...p, pump_code: data.next_code, name: `${p.name} (copy)` }, data, reload); }; });
  $$('[data-del]').forEach((b) => { b.onclick = async () => { const p = find(b.dataset.del); if (!confirm(`Delete pump ${p.pump_code}?`)) return; await call('deletePump', p.id); toast('Pump deleted'); reload(); }; });
}, 's1-pumps');

// ---------- 9. Solids control ----------
const screenRow = (s = {}, types = []) => `<tr><td class="muted">${s.position || ''}</td><td><input data-k="mesh" value="${esc(s.mesh ?? '')}" style="width:80px"></td><td><input data-k="api_number" value="${esc(s.api_number ?? '')}" style="width:80px"></td>
  <td class="num"><input data-k="opening_um" data-q="screen_opening" type="number" step="any" value="${esc(dn(s.opening_um, 'screen_opening'))}" style="width:90px"></td><td><select data-k="screen_type">${opt(types, s.screen_type, { blankLabel: '' })}</select></td></tr>`;
function shakerDialog(s, data, reload) {
  const o = data.options;
  const m = openModal({
    title: s.id ? `${s.shaker_code} · ${s.name}` : 'New shale shaker', size: 'medium',
    body: `<div class="formrow" id="sf">${fields([
      { k: 'shaker_code', label: 'Shaker ID', req: true }, { k: 'name', label: 'Shaker name', req: true }, { k: 'manufacturer', label: 'Manufacturer' }, { k: 'model', label: 'Model' },
      { k: 'number_of_screens', label: 'Number of screens', type: 'number' }, { k: 'screen_type', label: 'Screen type', type: 'select', options: o.screenTypes },
      { k: 'rated_capacity_m3min', label: 'Rated capacity', type: 'number', q: 'flow_rate' }, { k: 'status', label: 'Status', type: 'select', options: o.statuses, req: true },
    ], { status: 'Active', shaker_code: data.next_shaker_code, number_of_screens: 4, ...s })}</div>
      <h2 style="margin-top:12px">Screens</h2><table class="edit compact" id="scr"><thead><tr><th>Deck</th><th>Mesh</th><th>API number</th><th class="num">${uh('Opening', 'screen_opening')}</th><th>Screen type</th></tr></thead><tbody></tbody></table>`,
    buttons: [{ label: 'Cancel' }, {
      label: 'Save shaker', cls: 'primary',
      onClick: async (mm) => {
        const v = readFields($('#sf', mm.body));
        v.screens = $$('#scr tbody tr', mm.body).map((tr) => readFields(tr));
        await call('saveShaker', S1.wellId, { ...v, id: s.id || null, row_version: s.row_version }); toast('Shaker saved'); reload();
      },
    }],
  });
  const body = $('#scr tbody', m.body);
  // Adds or removes deck rows as the number of screens changes; existing rows keep their values and focus.
  const draw = () => {
    const want = Math.max(0, Math.min(12, Math.floor(Number($('[data-k="number_of_screens"]', m.body).value) || 0)));
    const rows = $$('tr', body);
    for (let i = rows.length; i < want; i++) body.insertAdjacentHTML('beforeend', screenRow({ ...((s.screens || [])[i] || {}), position: i + 1 }, o.screenTypes));
    rows.slice(want).forEach((tr) => tr.parentNode.removeChild(tr));
  };
  draw();
  $('[data-k="number_of_screens"]', m.body).addEventListener('input', draw);
}
function equipDialog(e, data, reload) {
  const o = data.options;
  const m = openModal({
    title: e.id ? `${e.equip_code} · ${e.name}` : `New ${e.category ? e.category.toLowerCase() : 'equipment'}`, size: 'medium',
    body: `<div class="formrow" id="ef">${fields([
      { k: 'category', label: 'Category', type: 'select', options: o.categories, req: true }, { k: 'equip_code', label: 'Equipment ID', help: 'Left blank, it is assigned automatically.' },
      { k: 'name', label: 'Name', req: true }, { k: 'equipment_type', label: 'Type' }, { k: 'manufacturer', label: 'Manufacturer' }, { k: 'model', label: 'Model' },
      { k: 'units', label: 'Number of units', type: 'number' }, { k: 'rated_capacity_m3min', label: 'Rated capacity per unit', type: 'number', q: 'flow_rate' },
      { k: 'operating_params', label: 'Operating parameters', cls: 'wide', help: 'For example cone size, bowl speed, G-force.' },
      { k: 'status', label: 'Status', type: 'select', options: o.statuses, req: true }, { k: 'remarks', label: 'Remarks', type: 'textarea', cls: 'full' },
    ], { status: 'Active', units: 1, ...e })}</div>
    <div id="mcScr"><h2 style="margin-top:12px">Screens</h2><p class="hint" style="margin-top:0">The mud cleaner's screen deck: screens are kept like a shaker's and shown on the daily report (12.0 Solids control equipment).</p>
      <div class="formrow" id="mcf">${fields([
    { k: 'number_of_screens', label: 'Number of screens', type: 'number' }, { k: 'screen_type', label: 'Screen type', type: 'select', options: o.screenTypes },
  ], { number_of_screens: e.id ? e.number_of_screens : 2, screen_type: e.screen_type })}</div>
      <table class="edit compact" id="scr"><thead><tr><th>Deck</th><th>Mesh</th><th>API number</th><th class="num">${uh('Opening', 'screen_opening')}</th><th>Screen type</th></tr></thead><tbody></tbody></table></div>`,
    buttons: [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: async (mm) => {
      const v = readFields($('#ef', mm.body));
      if ((o.screened || []).includes(v.category)) { Object.assign(v, readFields($('#mcf', mm.body))); v.screens = $$('#scr tbody tr', mm.body).map((tr) => readFields(tr)); }
      await call('saveSolidsEquipment', S1.wellId, { ...v, id: e.id || null, row_version: e.row_version }); toast('Equipment saved'); reload();
    } }],
  });
  // Screens only for a mud cleaner; the deck rows follow the number of screens, as for a shaker.
  const body = $('#scr tbody', m.body);
  const draw = () => {
    const want = Math.max(0, Math.min(12, Math.floor(Number($('#mcf [data-k="number_of_screens"]', m.body).value) || 0)));
    const rows = $$('tr', body);
    for (let i = rows.length; i < want; i++) body.insertAdjacentHTML('beforeend', screenRow({ ...((e.screens || [])[i] || {}), position: i + 1 }, o.screenTypes));
    rows.slice(want).forEach((tr) => tr.parentNode.removeChild(tr));
  };
  const show = () => { $('#mcScr', m.body).style.display = (o.screened || []).includes($('#ef [data-k="category"]', m.body).value) ? '' : 'none'; };
  draw(); show();
  $('#mcf [data-k="number_of_screens"]', m.body).addEventListener('input', draw);
  $('#ef [data-k="category"]', m.body).addEventListener('change', show);
}

s1view('s1-solids', async () => {
  const h = await wellHeader('Solids control equipment', 'Well management · Step 9', 's1-solids');
  if (!h) return;
  const data = await call('listSolids', S1.wellId);
  const sm = data.summary;
  const reload = () => go('s1-solids');
  const full = sm.shakers >= sm.max_shakers;
  h.body.innerHTML = `
    <div class="kpis">${kpi('Shale shakers', `${sm.shakers} / ${sm.max_shakers}`, `${sm.shakers_active} active`)}${kpi('Shaker capacity', `${dv(sm.shaker_capacity_m3min, 'flow_rate')} <span class="u">${esc(ul('flow_rate'))}</span>`, 'active shakers')}
      ${sm.by_category.map((c) => kpi(c.category, c.units, c.items ? `${c.active} of ${c.items} active` : 'none')).join('')}</div>
    <div class="panel" style="padding:0"><div class="toolbar" style="padding:10px 12px 0"><h2 style="margin:0">Shale shakers</h2><span class="spacer"></span>
      ${full ? `<span class="hint">The maximum of ${sm.max_shakers} shakers is reached.</span>` : ''}${can('edit') ? `<button class="btn primary" id="addSh" ${full ? 'disabled' : ''}>+ Add shaker</button>` : ''}</div>
      ${dataTable([
    { k: 'shaker_code', label: 'ID', fmt: (r) => `<b>${esc(r.shaker_code)}</b>` }, { k: 'name', label: 'Name' }, { k: 'mm', label: 'Manufacturer / model', fmt: (r) => esc([r.manufacturer, r.model].filter(Boolean).join(' ')) },
    { k: 'number_of_screens', label: 'Screens', num: true }, { k: 'screen_type', label: 'Screen type' },
    { k: 'mesh', label: 'Mesh / API', fmt: (r) => esc(r.screens.map((x) => x.api_number ? `API ${x.api_number}` : x.mesh || '–').join(', ')) },
    { k: 'rated_capacity_m3min', label: 'Capacity', q: 'flow_rate' }, { k: 'status', label: 'Status', fmt: (r) => pill(r.status) },
  ], data.shakers, { empty: 'No shakers yet.', tools: can('edit') ? (r) => `<button class="btn sm" data-esh="${r.id}">Edit</button><button class="btn sm" data-dsh="${r.id}" ${full ? 'disabled' : ''}>Duplicate</button><button class="btn sm danger" data-xsh="${r.id}">Delete</button>` : null })}</div>
    <div class="panel" style="padding:0"><div class="toolbar" style="padding:10px 12px 0"><h2 style="margin:0">Other equipment</h2><span class="spacer"></span>
      ${can('edit') ? `<select id="newCat" style="width:180px">${opt(data.options.categories, '')}</select><button class="btn primary" id="addEq">+ Add</button>` : ''}</div>
      ${dataTable([
    { k: 'category', label: 'Category' }, { k: 'equip_code', label: 'ID', fmt: (r) => `<b>${esc(r.equip_code)}</b>` }, { k: 'name', label: 'Name' }, { k: 'equipment_type', label: 'Type' },
    { k: 'mm', label: 'Manufacturer / model', fmt: (r) => esc([r.manufacturer, r.model].filter(Boolean).join(' ')) }, { k: 'units', label: 'Units', num: true },
    { k: 'rated_capacity_m3min', label: 'Capacity per unit', q: 'flow_rate' },
    { k: 'screens', label: 'Screens (mesh / API)', fmt: (r) => esc((r.screens || []).length ? r.screens.map((x) => x.api_number ? `API ${x.api_number}` : x.mesh || '–').join(', ') : '') },
    { k: 'operating_params', label: 'Operating parameters' }, { k: 'status', label: 'Status', fmt: (r) => pill(r.status) },
  ], data.equipment, { empty: 'No mud cleaners, desanders, desilters, degassers, centrifuges or mud coolers yet.', tools: can('edit') ? (r) => `<button class="btn sm" data-eeq="${r.id}">Edit</button><button class="btn sm" data-deq="${r.id}">Duplicate</button><button class="btn sm danger" data-xeq="${r.id}">Delete</button>` : null })}</div>`;
  const sh = (id) => data.shakers.find((s) => s.id === Number(id));
  const eqp = (id) => data.equipment.find((s) => s.id === Number(id));
  if ($('#addSh')) $('#addSh').onclick = () => shakerDialog({}, data, reload);
  if ($('#addEq')) $('#addEq').onclick = () => equipDialog({ category: $('#newCat').value }, data, reload);
  $$('[data-esh]').forEach((b) => { b.onclick = () => shakerDialog(sh(b.dataset.esh), data, reload); });
  $$('[data-dsh]').forEach((b) => { b.onclick = async () => { await call('duplicateShaker', Number(b.dataset.dsh)); toast('Shaker duplicated'); reload(); }; });
  $$('[data-xsh]').forEach((b) => { b.onclick = async () => { if (!confirm('Delete this shaker?')) return; await call('deleteShaker', Number(b.dataset.xsh)); toast('Shaker deleted'); reload(); }; });
  $$('[data-eeq]').forEach((b) => { b.onclick = () => equipDialog(eqp(b.dataset.eeq), data, reload); });
  $$('[data-deq]').forEach((b) => { b.onclick = async () => { await call('duplicateSolidsEquipment', Number(b.dataset.deq)); toast('Equipment duplicated'); reload(); }; });
  $$('[data-xeq]').forEach((b) => { b.onclick = async () => { if (!confirm('Delete this equipment?')) return; await call('deleteSolidsEquipment', Number(b.dataset.xeq)); toast('Equipment deleted'); reload(); }; });
}, 's1-solids');
