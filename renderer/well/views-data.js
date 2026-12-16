'use strict';
/* global S1, s1view, can, $, $$, esc, blank, toast, call, go, state, wellHeader, pill, tag, dv, dn, cv, uu, ul, uh, opt, kpi, issuesList,
   fields, readFields, openModal, ask, dataTable, openImport, downloadTemplate, downloadBytes, importHistoryHtml, bindImportHistory, revisionPage,
   xyPlot, formationColumn, lithLegend, programmeSchematic, Units */
// Steps 2 to 6 and 10: master inventory, OBM formulations, PDDP, approved mud programme, planned survey, formations.

// Mark OBM / survey "not applicable" for this well (approver), with a reason.
async function naPanel(module, el, what) {
  const st = await call('wellSetupStatus', S1.wellId);
  const m = st.modules.find((x) => x.code === module);
  el.innerHTML = `<div class="panel"><div class="toolbar" style="margin:0"><div><b>Not applicable for this well?</b>
    <div class="hint">${m.not_applicable ? `Marked not applicable: ${esc(m.na_reason || '')}` : `For example, ${what}. An approver can mark this step not applicable with a reason.`}</div></div><span class="spacer"></span>
    ${can('approve') ? `<button class="btn" id="naBtn">${m.not_applicable ? 'Make applicable again' : 'Mark not applicable'}</button>` : ''}</div></div>`;
  if (!$('#naBtn', el)) return;
  $('#naBtn', el).onclick = async () => {
    if (m.not_applicable) { await call('setModuleNotApplicable', S1.wellId, module, { notApplicable: false }); }
    else {
      const v = await ask('Mark step not applicable', [{ k: 'reason', label: 'Reason', req: true }], {}, 'Mark not applicable');
      if (!v) return;
      await call('setModuleNotApplicable', S1.wellId, module, { notApplicable: true, reason: v.reason });
    }
    toast('Saved'); go(state.view);
  };
}

// ---------- 2. Master inventory ----------
const PRODUCT_FIELDS = [
  { k: 'code', label: 'Product code', req: true }, { k: 'name', label: 'Product name', req: true },
  { k: 'description', label: 'Description', cls: 'wide' }, { k: 'category', label: 'Category', list: 'dlCats' },
  { k: 'product_group', label: 'Product group' }, { k: 'unit', label: 'Unit of measurement', req: true },
  { k: 'sg', label: 'Specific gravity', type: 'number' }, { k: 'density_kgm3', label: 'Density', type: 'number', q: 'density' },
  { k: 'packaging', label: 'Packaging type' }, { k: 'consumption_unit', label: 'Standard consumption unit' },
  { k: 'pack_size', label: 'Pack size (per unit)', type: 'number', help: 'Net content of one unit, for the volume a product adds to the mud.' },
  { k: 'pack_unit', label: 'Pack size unit', type: 'select', options: ['kg', 'lb', 'tonne', 'L', 'gal', 'bbl', 'm3'] },
  { k: 'supplier', label: 'Supplier' }, { k: 'unit_price', label: 'Product cost', type: 'number' }, { k: 'currency', label: 'Currency' },
  { k: 'status', label: 'Status', type: 'select', options: ['Active', 'Inactive', 'Discontinued'], req: true },
];
function productDialog(p, cats, onSaved) {
  openModal({
    title: p.id ? `Product ${p.code}` : 'New product', size: 'medium',
    body: `<div class="formrow">${fields(PRODUCT_FIELDS, { status: 'Active', ...p })}</div><datalist id="dlCats">${cats.map((c) => `<option value="${esc(c.name)}">`).join('')}</datalist>
      ${p.usage_count ? `<p class="hint">Used in ${p.usage_count} daily report lines. Changes apply to new reports; saved reports keep their own prices.</p>` : ''}`,
    buttons: [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: async (m) => { await call('saveProductMaster', { ...readFields(m.body), id: p.id || null, row_version: p.row_version }); toast('Product saved'); onSaved(); } }],
  });
}

s1view('s1-inventory', async (opt0 = {}) => {
  const h = await wellHeader('Master inventory', 'Well management · Step 2', 's1-inventory');
  if (!h) return;
  const tab = opt0.tab || 'well';
  const filter = { search: opt0.search || '', status: opt0.status || '', category: opt0.category || '' };
  const [wellProducts, cats] = await Promise.all([call('listWellProducts', S1.wellId), call('listProductCategories')]);
  const master = tab === 'master' ? await call('listProductMaster', { ...filter, wellId: S1.wellId }) : [];
  const reopen = (o = {}) => window.S1VIEWS['s1-inventory']({ tab, ...filter, ...o });
  const masterTotal = cats.reduce((a, c) => a + c.products, 0);
  h.body.innerHTML = `
    <div class="kpis">${kpi('Products in master list', masterTotal)}${kpi('Assigned to this well', wellProducts.filter((p) => p.status === 'Active').length)}${kpi('Categories', cats.length)}</div>
    <div class="toolbar"><div class="tabs" style="margin:0;border:0"><button data-tab="well" class="${tab === 'well' ? 'on' : ''}">Products for this well</button><button data-tab="master" class="${tab === 'master' ? 'on' : ''}">Master product list</button><button data-tab="hist" class="${tab === 'hist' ? 'on' : ''}">Import history</button></div>
      <span class="spacer"></span><button class="btn" id="dlMaster" title="${tab === 'master' && (filter.search || filter.category || filter.status) ? 'Saves the products that match the search and filters below' : 'Saves every product in the master list'}">Download master list</button><button class="btn" id="tpl">Download template</button>${can('edit') ? '<button class="btn" id="imp">Import from Excel</button><button class="btn primary" id="newP">+ New product</button>' : ''}</div>
    <div id="tabBody" class="panel" style="padding:0"></div>`;
  $$('[data-tab]').forEach((b) => { b.onclick = () => reopen({ tab: b.dataset.tab }); });
  $('#tpl').onclick = () => downloadTemplate('inventory', S1.wellId);
  $('#dlMaster').onclick = async () => {
    const f = tab === 'master' ? filter : {};
    const bytes = await call('exportProductMaster', f);
    const filtered = !!(f.search || f.category || f.status);
    downloadBytes(bytes, `master-product-list${filtered ? '-filtered' : ''}-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };
  if ($('#imp')) $('#imp').onclick = () => openImport('inventory', { wellId: S1.wellId, title: 'Import master inventory', onDone: () => reopen() });
  if ($('#newP')) $('#newP').onclick = () => productDialog({}, cats, () => reopen({ tab: 'master' }));
  const body = $('#tabBody');

  if (tab === 'well') {
    body.innerHTML = wellProducts.length ? `<div class="scroll" style="max-height:600px;border:0"><table class="edit compact"><thead><tr><th>Code</th><th>Product</th><th>Category</th><th>Unit</th><th>Packaging</th><th class="num">Master price</th><th class="num">Price for this well</th><th>Currency</th><th class="num">Minimum stock</th><th>Status</th><th></th></tr></thead><tbody>
      ${wellProducts.map((p) => `<tr data-pid="${p.product_id}" class="${p.status !== 'Active' ? 'inactive' : ''}"><td><b>${esc(p.code)}</b></td><td>${esc(p.name)}</td><td>${esc(p.category || '')}</td><td>${esc(p.unit || '')}</td><td>${esc(p.packaging || '')}</td>
        <td class="num">${dv(p.master_price)} ${esc(p.master_currency || '')}</td>
        <td class="num"><input data-k="unit_price" type="number" step="any" value="${esc(p.unit_price ?? '')}" placeholder="${esc(p.master_price ?? '')}" style="width:100px"></td>
        <td><input data-k="currency" value="${esc(p.currency || '')}" placeholder="${esc(p.master_currency || '')}" style="width:64px"></td>
        <td class="num"><input data-k="min_stock" type="number" step="any" value="${esc(p.min_stock ?? '')}" style="width:90px"></td>
        <td>${pill(p.status)}</td><td class="rowtools">${can('edit') ? `<button class="btn sm" data-savewp="${p.product_id}">Save</button><button class="btn sm danger" data-unwp="${p.product_id}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">No products assigned to this well yet. Import the master inventory, or open the master product list and assign products.</div>';
    if (!can('edit')) $$('input', body).forEach((i) => { i.disabled = true; });
    $$('[data-savewp]', body).forEach((b) => { b.onclick = async () => { const tr = b.closest('tr'); await call('updateWellProduct', S1.wellId, Number(b.dataset.savewp), readFields(tr)); toast('Saved'); }; });
    $$('[data-unwp]', body).forEach((b) => { b.onclick = async () => { if (!window.confirm('Remove this product from the well inventory?')) return; await call('setWellProducts', S1.wellId, [Number(b.dataset.unwp)], false); toast('Removed from this well'); reopen(); }; });
  } else if (tab === 'master') {
    body.innerHTML = `<div class="toolbar" style="padding:10px 12px 0"><input id="pq" placeholder="Search code, name, supplier" value="${esc(filter.search)}" style="max-width:260px">
        <select id="pcat" style="max-width:200px">${opt(cats.map((c) => c.name), filter.category, { blankLabel: 'All categories' })}</select>
        <select id="pst" style="max-width:150px">${opt(['Active', 'Inactive', 'Discontinued'], filter.status, { blankLabel: 'Any status' })}</select>
        <span class="spacer"></span>${can('edit') ? '<button class="btn" id="assign">Assign selected to this well</button>' : ''}</div>
      <div class="scroll" style="max-height:600px;border:0;margin-top:8px">${dataTable([
      { k: 'sel', label: '', fmt: (r) => `<input type="checkbox" data-sel="${r.id}" style="width:auto" ${r.well_link_id && r.well_status === 'Active' ? 'checked disabled' : ''}>` },
      { k: 'code', label: 'Code', fmt: (r) => `<b>${esc(r.code)}</b>` }, { k: 'name', label: 'Product' }, { k: 'category', label: 'Category' }, { k: 'unit', label: 'Unit' },
      { k: 'packaging', label: 'Packaging' }, { k: 'sg', label: 'SG', num: true }, { k: 'supplier', label: 'Supplier' },
      { k: 'unit_price', label: 'Cost', num: true, fmt: (r) => `${dv(r.unit_price)} ${esc(r.currency || '')}` },
      { k: 'status', label: 'Status', fmt: (r) => pill(r.status || 'Active') },
      { k: 'w', label: 'This well', fmt: (r) => (r.well_link_id ? pill(r.well_status) : '') },
    ], master, { empty: 'No products match.', cls: 'data compact', rowAttr: (r) => `class="clickable" data-prod="${r.id}"` })}</div>`;
    let t;
    const refilter = () => reopen({ tab: 'master', search: $('#pq').value, category: $('#pcat').value, status: $('#pst').value });
    $('#pq').oninput = () => { clearTimeout(t); t = setTimeout(async () => { await refilter(); const q = $('#pq'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 300); };
    $('#pcat').onchange = refilter; $('#pst').onchange = refilter;
    $$('tr[data-prod]', body).forEach((tr) => tr.addEventListener('click', (e) => { if (e.target.closest('input')) return; if (can('edit')) productDialog(master.find((p) => p.id === Number(tr.dataset.prod)), cats, refilter); }));
    if ($('#assign')) {
      $('#assign').onclick = async () => {
        const ids = $$('[data-sel]:checked:not(:disabled)', body).map((c) => Number(c.dataset.sel));
        if (!ids.length) { toast('Tick the products to assign first.', true); return; }
        await call('setWellProducts', S1.wellId, ids, true); toast(`${ids.length} products assigned`); refilter();
      };
    }
  } else {
    body.style.padding = '12px';
    body.innerHTML = await importHistoryHtml('inventory', null);
    bindImportHistory(body, 'inventory', () => reopen());
  }
}, 's1-inventory');

// ---------- 3. OBM Master ----------
const OBM_FIELDS = [
  { k: 'formulation_code', label: 'Formulation ID', req: true }, { k: 'name', label: 'Formulation name', req: true, cls: 'wide' },
  { k: 'mud_system', label: 'Mud system' }, { k: 'base_oil', label: 'Base oil' }, { k: 'owr', label: 'Oil/water ratio' },
  { k: 'emulsifier', label: 'Emulsifier' }, { k: 'wetting_agent', label: 'Wetting agent' }, { k: 'lime', label: 'Lime' },
  { k: 'organophilic_clay', label: 'Organophilic clay' }, { k: 'rheology_modifier', label: 'Rheology modifier' },
  { k: 'fluid_loss_additive', label: 'Fluid loss additive' }, { k: 'brine_type', label: 'Brine type' }, { k: 'weighting_material', label: 'Weighting material' },
  { k: 'mud_weight_kgm3', label: 'Mud weight', type: 'number', q: 'mud_weight' }, { k: 'reference_formulation', label: 'Reference formulation' },
  { k: 'temp_min_c', label: 'Temperature min', type: 'number', q: 'temperature' }, { k: 'temp_max_c', label: 'Temperature max', type: 'number', q: 'temperature' },
  { k: 'fluid_class', label: 'Fluid class' }, { k: 'contract_type', label: 'Contract' }, { k: 'unit_size', label: 'Unit size' },
  { k: 'unit_price', label: 'Unit price', type: 'number' }, { k: 'currency', label: 'Currency' },
  { k: 'remarks', label: 'Remarks', type: 'textarea', cls: 'full' },
];
// Unit price as stored, with its currency when the price list states one.
const obmPrice = (r) => (blank(r.unit_price) ? '' : `${esc(Number(r.unit_price).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 }))}${r.currency ? ` ${esc(r.currency)}` : ''}`);
const compRow = (c = {}) => `<tr><td><input data-k="product_name" value="${esc(c.product_name || '')}" list="dlProds"></td><td><input data-k="function" value="${esc(c.function || '')}"></td>
  <td class="num"><input data-k="concentration_kgm3" data-q="concentration" type="number" step="any" value="${esc(dn(c.concentration_kgm3, 'concentration'))}"></td><td><button class="x" data-rmc>×</button></td></tr>`;

async function obmEditor(rev, onSaved) {
  const prods = await call('listProductMaster', {});
  openModal({
    title: rev && rev.formulation_code ? `${rev.formulation_code}: new revision` : 'New OBM formulation',
    body: `<p class="hint">Saving always creates a new draft revision. Earlier revisions, including approved ones, stay unchanged.</p>
      <div class="formrow" id="of">${fields(OBM_FIELDS.map((f) => ({ ...f, ro: f.k === 'formulation_code' && rev && rev.formulation_code })), rev || {})}</div>
      <h2 style="margin-top:14px">Products</h2><table class="edit compact" id="comps"><thead><tr><th>Product</th><th>Function</th><th class="num">${uh('Concentration', 'concentration')}</th><th></th></tr></thead>
      <tbody>${(rev && rev.components ? rev.components : [{}]).map(compRow).join('')}</tbody></table><button class="btn sm" id="addC" style="margin-top:6px">+ Add product</button>
      <datalist id="dlProds">${prods.map((p) => `<option value="${esc(p.name)}">${esc(p.code)}</option>`).join('')}</datalist>`,
    buttons: [{ label: 'Cancel' }, {
      label: 'Save as new revision', cls: 'primary',
      onClick: async (m) => {
        const f = readFields($('#of', m.body));
        if (rev && rev.formulation_code) f.formulation_code = rev.formulation_code;
        f.components = $$('#comps tbody tr', m.body).map((tr) => readFields(tr)).filter((c) => !blank(c.product_name));
        const r = await call('saveObmFormulation', f);
        toast(r.created ? `Revision ${r.revision_no} saved as draft` : 'Nothing changed, no new revision');
        onSaved(r);
      },
    }],
    onOpen: (m) => {
      const bind = () => $$('[data-rmc]', m.body).forEach((b) => { b.onclick = () => { if (askDelete('this product from the formulation')) b.closest('tr').remove(); }; });
      bind();
      $('#addC', m.body).onclick = () => { $('#comps tbody', m.body).insertAdjacentHTML('beforeend', compRow()); bind(); };
    },
  });
}

async function obmDetail(formId, onChange) {
  const f = await call('getObmFormulation', formId);
  const fmtV = (k, v) => { const fd = OBM_FIELDS.find((x) => x.k === k); return fd && fd.q ? dv(v, fd.q) : esc(v ?? ''); };
  const m = openModal({
    title: `${f.formulation_code} · ${f.name}`,
    body: `<div class="toolbar"><span class="muted">${f.revisions.length} revisions. Tick two to compare.</span><span class="spacer"></span><button class="btn" id="cmp">Compare ticked</button>${can('edit') ? '<button class="btn primary" id="edit">Edit (new revision)</button>' : ''}</div>
      ${f.revisions.map((r) => `<div class="panel"><div class="toolbar" style="margin-bottom:6px"><input type="checkbox" data-cmp="${r.id}" style="width:auto"><b>Revision ${r.revision_no}</b> ${pill(r.status)} ${tag(r.source)}
        <span class="muted">${esc(r.created_by || '')} ${esc(String(r.created_at || '').slice(0, 16))}${r.approved_at ? ` · approved by ${esc(r.approved_by)} ${esc(String(r.approved_at).slice(0, 16))}` : ''}</span><span class="spacer"></span>
        ${r.status === 'Draft' && can('approve') ? `<button class="btn sm primary" data-appr="${r.id}">Approve</button>` : ''}</div>
        <div class="formrow">${OBM_FIELDS.filter((x) => !['formulation_code', 'name'].includes(x.k) && !blank(r[x.k])).map((x) => `<div><label>${uh(x.label, x.q)}</label><div>${fmtV(x.k, r[x.k])}</div></div>`).join('')}</div>
        ${r.components.length ? dataTable([{ k: 'product_name', label: 'Product' }, { k: 'function', label: 'Function' }, { k: 'concentration_kgm3', label: 'Concentration', q: 'concentration' }, { k: 'orig', label: 'As imported', fmt: (c) => (c.orig_unit ? `${esc(c.orig_value)} ${esc(c.orig_unit)}` : '') }], r.components, { cls: 'data compact' }) : ''}</div>`).join('')}`,
    buttons: [{ label: 'Close' }],
  });
  $$('[data-appr]', m.body).forEach((b) => { b.onclick = async () => { await call('approveObmRevision', Number(b.dataset.appr)); toast('Revision approved'); m.close(); onChange(); obmDetail(formId, onChange); }; });
  if ($('#edit', m.body)) $('#edit', m.body).onclick = () => { m.close(); obmEditor(f.revisions[0], () => { onChange(); obmDetail(formId, onChange); }); };
  $('#cmp', m.body).onclick = async () => {
    const ids = $$('[data-cmp]:checked', m.body).map((c) => Number(c.dataset.cmp));
    if (ids.length < 2) { toast('Tick at least two revisions.', true); return; }
    obmCompare(ids);
  };
}
async function obmCompare(ids) {
  const c = await call('compareObmRevisions', ids);
  const label = (k) => (OBM_FIELDS.find((x) => x.k === k) || { label: k }).label;
  const q = (k) => (OBM_FIELDS.find((x) => x.k === k) || {}).q;
  openModal({
    title: 'Compare OBM revisions', size: 'medium',
    body: `<table class="data compact"><thead><tr><th></th>${c.revisions.map((r) => `<th>${esc(r.code)} rev ${r.revision_no} ${pill(r.status)}</th>`).join('')}</tr></thead><tbody>
      ${c.fields.map((f) => `<tr class="${f.differs ? 'diff' : ''}"><td>${uh(label(f.key), q(f.key))}</td>${f.values.map((v) => `<td>${q(f.key) ? dv(v, q(f.key)) : esc(v ?? '')}</td>`).join('')}</tr>`).join('')}
      <tr class="group"><td colspan="${c.revisions.length + 1}"><b>Products</b> <span class="u">(${esc(ul('concentration'))})</span></td></tr>
      ${c.components.map((p) => `<tr class="${p.differs ? 'diff' : ''}"><td>${esc(p.product_name)}</td>${p.values.map((v) => `<td>${dv(v, 'concentration')}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <p class="hint">Highlighted rows differ.</p>`,
    buttons: [{ label: 'Close' }],
  });
}

s1view('s1-obm', async () => {
  const h = await wellHeader('OBM Master', 'Well management · Step 3', 's1-obm');
  if (!h) return;
  const [list, chosen] = await Promise.all([call('listObmFormulations', {}), call('listWellFormulations', S1.wellId)]);
  const inWell = new Set(chosen.map((c) => c.formulation_code));
  const reload = () => go('s1-obm');
  const canAppr = can('approve');
  const revOf = (r) => r.approved_revision_id || r.latest_revision_id;
  // 1. Upload the OBM master. 2. Select formulations. 3. Add them to this well (and approve). The well's OBM inventory is on top.
  h.body.innerHTML = `
    <div class="toolbar"><span class="muted">${list.length} formulation${list.length === 1 ? "" : "s"} in the OBM Master · ${chosen.length} in this well's OBM inventory</span><span class="spacer"></span>
      <button class="btn" id="tpl">Download template</button>${can('edit') ? '<button class="btn" id="newF">+ New formulation</button><button class="btn primary" id="imp">Upload OBM Master (Excel)</button>' : ''}</div>
    <div class="panel"><h2>OBM inventory for this well</h2>${chosen.length ? dataTable([
    { k: 'formulation_code', label: 'Formulation ID', fmt: (r) => `<b>${esc(r.formulation_code)}</b>` }, { k: 'name', label: 'Name' }, { k: 'revision_no', label: 'Revision', num: true },
    { k: 'status', label: 'Status', fmt: (r) => pill(r.status) }, { k: 'mud_weight_kgm3', label: 'Mud weight', q: 'mud_weight' }, { k: 'owr', label: 'OWR' }, { k: 'contract_type', label: 'Contract' },
    { k: 'unit_size', label: 'Unit size' }, { k: 'unit_price', label: 'Unit price', num: true, fmt: obmPrice },
  ], chosen, { cls: 'data compact', tools: can('edit') ? (r) => `${r.status !== 'Approved' && canAppr ? '<button class="btn sm" data-apprw>Approve</button> ' : ''}<button class="btn sm danger" data-rmf="${r.revision_id}" data-name="${esc(r.formulation_code)}">Remove</button>` : null })
    : '<div class="empty">No OBM added to this well yet. Tick formulations in the OBM Master below (or the box in the header for all of them) and press "Add selected to well".</div>'}
      ${chosen.some((c) => c.status !== 'Approved') ? `<div class="notice warn" style="margin-top:8px;display:flex;align-items:center;gap:10px"><span>${chosen.filter((c) => c.status !== 'Approved').length} formulation(s) in this well are not approved yet, so the OBM step is not complete.${canAppr ? '' : ' Ask a user with approval rights to approve them.'}</span>${canAppr ? '<span class="spacer" style="flex:1"></span><button class="btn primary" id="apprAll">Approve all</button>' : ''}</div>`
    : chosen.length ? '<div class="notice ok" style="margin-top:8px">OBM step complete: every formulation in this well is approved.</div>' : ''}</div>
    <div class="panel"><h2>OBM Master</h2>
      <div class="toolbar"><input id="obmFind" placeholder="Search ID, name, contract, mud weight" style="width:260px">
        <select id="obmContract" style="width:auto"><option value="">All contracts</option>${[...new Set(list.map((r) => r.contract_type).filter(Boolean))].sort().map((c) => `<option>${esc(c)}</option>`).join('')}</select>
        <span class="muted" id="obmCount"></span><span class="spacer"></span>
        ${can('edit') ? `<button class="btn primary" id="addSel" disabled>${canAppr ? 'Add selected to well &amp; approve' : 'Add selected to well'}</button>` : ''}</div>
      ${dataTable([
    { k: 'pick', label: 'Select', labelHtml: can('edit') ? '<input type="checkbox" id="obmHead" style="width:auto" title="Select all shown">' : '', fmt: (r) => (inWell.has(r.formulation_code) ? '<span class="tag approved" title="Already in this well">in well</span>' : `<input type="checkbox" style="width:auto" data-pick="${revOf(r)}" ${can('edit') ? '' : 'disabled'}>`) },
    { k: 'formulation_code', label: 'Formulation ID', fmt: (r) => `<b>${esc(r.formulation_code)}</b>` }, { k: 'name', label: 'Name' }, { k: 'mud_system', label: 'Mud system' },
    { k: 'base_oil', label: 'Base oil' }, { k: 'owr', label: 'OWR' }, { k: 'mud_weight_kgm3', label: 'Mud weight', q: 'mud_weight' },
    { k: 'contract_type', label: 'Contract' }, { k: 'unit_size', label: 'Unit size' }, { k: 'unit_price', label: 'Unit price', num: true, fmt: obmPrice },
    { k: 'ap', label: 'Status', fmt: (r) => (r.approved_revision_id ? '<span class="tag approved">approved</span>' : pill(r.latest_status)) },
  ], list, { empty: 'The OBM Master is empty. Upload the OBM master Excel sheet.', rowAttr: (r) => `class="clickable" data-form="${r.id}"` })}</div>
    <div id="naSlot"></div>
    <div class="panel"><h2>Import history</h2><div id="histSlot"></div></div>`;
  $('#tpl').onclick = () => downloadTemplate('obm', S1.wellId);
  if ($('#imp')) $('#imp').onclick = () => openImport('obm', { wellId: S1.wellId, title: 'Upload OBM Master', onDone: reload });
  if ($('#newF')) $('#newF').onclick = () => obmEditor(null, reload);
  $$('tr[data-form]').forEach((tr) => tr.addEventListener('click', (e) => { if (e.target.closest('input')) return; obmDetail(Number(tr.dataset.form), reload); }));
  const rowsEl = () => $$('tr[data-form]');
  const shownRows = () => rowsEl().filter((tr) => tr.style.display !== 'none');
  const picked = () => $$('[data-pick]:checked').map((c) => Number(c.dataset.pick));
  const count = () => {
    const n = picked().length;
    $('#obmCount').textContent = `${shownRows().length} shown${n ? ` · ${n} selected` : ''}`;
    if ($('#addSel')) $('#addSel').disabled = !n;
    const boxes = shownRows().map((tr) => $('[data-pick]', tr)).filter(Boolean);
    if ($('#obmHead')) $('#obmHead').checked = boxes.length > 0 && boxes.every((b) => b.checked);
  };
  const applyFilter = () => {
    const t = $('#obmFind').value.trim().toLowerCase(); const c = $('#obmContract').value;
    const byId = new Map(list.map((r) => [String(r.id), r]));
    rowsEl().forEach((tr) => { const r = byId.get(tr.dataset.form); tr.style.display = (!t || tr.textContent.toLowerCase().includes(t)) && (!c || (r && r.contract_type === c)) ? '' : 'none'; });
    count();
  };
  $('#obmFind').oninput = applyFilter; $('#obmContract').onchange = applyFilter;
  if ($('#obmHead')) $('#obmHead').onchange = (e) => { shownRows().forEach((tr) => { const b = $('[data-pick]', tr); if (b) b.checked = e.target.checked; }); count(); };
  $$('[data-pick]').forEach((b) => { b.onchange = count; });
  const add = async (approve) => {
    const res = await call('addWellFormulations', S1.wellId, picked(), { approve });
    toast(`${res.added} added to this well${approve ? `, ${res.approved} approved` : ''}`);
    reload();
  };
  if ($('#addSel')) $('#addSel').onclick = () => add(canAppr);
  const apprAll = async () => { const r = await call('approveWellFormulations', S1.wellId); toast(`${r.approved + r.moved} formulation(s) approved`); reload(); };
  if ($('#apprAll')) $('#apprAll').onclick = apprAll;
  $$('[data-apprw]').forEach((b) => { b.onclick = apprAll; });
  $$('[data-rmf]').forEach((b) => {
    b.onclick = async () => {
      if (!window.confirm(`Remove ${b.dataset.name} from this well's OBM inventory? It stays in the OBM Master.`)) return;
      await call('removeWellFormulation', S1.wellId, Number(b.dataset.rmf));
      toast('Removed from this well');
      reload();
    };
  });
  count();
  naPanel('obm', $('#naSlot'), 'a well drilled only with water-based mud');
  $('#histSlot').innerHTML = await importHistoryHtml('obm', null);
  bindImportHistory($('#histSlot'), 'obm', reload);
}, 's1-obm');

// ---------- 4. Drilling programme (PDDP) ----------
const PDDP_COLS = [
  { k: 'phase_no', label: 'Phase', type: 'number', w: 50 }, { k: 'hole_section', label: 'Hole section', w: 150 },
  { k: 'hole_size_mm', label: 'Hole size', q: 'hole_size', d: 3, w: 80 }, { k: 'start_md_m', label: 'Start MD', q: 'depth', w: 90 },
  { k: 'td_md_m', label: 'Section TD', q: 'depth', w: 90 }, { k: 'casing_size_mm', label: 'Casing', q: 'hole_size', d: 3, w: 80 },
  { k: 'mud_system', label: 'Mud system', w: 120 }, { k: 'mud_weight_kgm3', label: 'Mud weight', q: 'mud_weight', w: 80 },
  { k: 'flow_rate_m3min', label: 'Flow rate', q: 'flow_rate', w: 80 }, { k: 'rop_mh', label: 'ROP', q: 'rop', w: 70 },
  { k: 'rheology', label: 'Rheology', w: 120 }, { k: 'operational_params', label: 'Operational parameters', w: 160 },
  { k: 'formations', label: 'Formations', w: 160 }, { k: 'remarks', label: 'Remarks', w: 160 },
];
const PDDP_CFG = {
  view: 's1-pddp', title: 'Drilling programme (PDDP)', crumb: 'Well management · Step 4', module: 'pddp', rowsTitle: 'Hole sections',
  api: { list: 'listProgrammeRevisions', get: 'getProgramme', current: 'currentProgramme', create: 'createProgrammeRevision', save: 'saveProgrammeSections', editApproved: 'editApprovedProgramme', approve: 'approveProgramme', del: 'deleteProgrammeDraft' },
  cols: PDDP_COLS,
  newRow: (rows = []) => { const last = rows[rows.length - 1]; return { source: 'manual', start_md_m: last ? last.td_md_m : 0, phase_no: last ? last.phase_no : 1 }; },
  intro: 'Import the PDDP or two-phase drilling programme. Section depths are checked for overlaps and gaps; a formation tops sheet in the same workbook is kept for the formation step.',
  viz: async (rev, el) => {
    const data = await call('programmeSchematic', S1.wellId, rev.id);
    el.innerHTML = `<div class="panel"><h2>Well schematic · revision ${rev.revision_no}</h2>${programmeSchematic(data)}</div>`;
  },
};
s1view('s1-pddp', (id) => revisionPage(PDDP_CFG, id), 's1-pddp');

// ---------- 5. Approved mud programme ----------
const MP_COLS = [
  { k: 'hole_section', label: 'Hole section', w: 110 }, { k: 'mud_system', label: 'Mud system', w: 110 },
  { k: 'start_md_m', label: 'From', q: 'depth', w: 80 }, { k: 'end_md_m', label: 'To', q: 'depth', w: 80 },
  { k: 'mw_min_kgm3', label: 'MW min', q: 'mud_weight', w: 70 }, { k: 'mw_max_kgm3', label: 'MW max', q: 'mud_weight', w: 70 },
  { k: 'pv_min_mpas', label: 'PV min', q: 'viscosity', w: 60 }, { k: 'pv_max_mpas', label: 'PV max', q: 'viscosity', w: 60 },
  { k: 'yp_min_pa', label: 'YP min', q: 'stress', w: 60 }, { k: 'yp_max_pa', label: 'YP max', q: 'stress', w: 60 },
  { k: 'gel10s_min_pa', label: 'Gel 10 s min', q: 'stress', w: 60 }, { k: 'gel10s_max_pa', label: 'Gel 10 s max', q: 'stress', w: 60 },
  { k: 'gel10m_min_pa', label: 'Gel 10 min min', q: 'stress', w: 60 }, { k: 'gel10m_max_pa', label: 'Gel 10 min max', q: 'stress', w: 60 },
  { k: 'api_fl_max_ml', label: 'API FL max', q: 'fluid_loss', w: 60 }, { k: 'hthp_fl_max_ml', label: 'HTHP FL max', q: 'fluid_loss', w: 60 },
  { k: 'es_min_v', label: 'ES min', q: 'voltage', w: 60 }, { k: 'owr', label: 'OWR', w: 60 },
  { k: 'calcium_min_mgl', label: 'Ca min', q: 'concentration_ion', w: 70 }, { k: 'calcium_max_mgl', label: 'Ca max', q: 'concentration_ion', w: 70 },
  { k: 'chloride_min_mgl', label: 'Cl min', q: 'concentration_ion', w: 70 }, { k: 'chloride_max_mgl', label: 'Cl max', q: 'concentration_ion', w: 70 },
  { k: 'total_solids_max_pct', label: 'Solids max', q: 'percent', w: 60 },
  { k: 'tvd_m', label: 'TVD', q: 'depth', w: 80 }, { k: 'max_inc_deg', label: 'Max inc (deg)', type: 'number', w: 60 }, { k: 'casing_size', label: 'Casing', w: 70 },
  { k: 'fv_min_sqt', label: 'FV min', q: 'funnel_viscosity', w: 60 }, { k: 'fv_max_sqt', label: 'FV max', q: 'funnel_viscosity', w: 60 },
  { k: 'mbt_min_kgm3', label: 'MBT min', q: 'concentration', w: 60 }, { k: 'mbt_max_kgm3', label: 'MBT max', q: 'concentration', w: 60 },
  { k: 'ph_min', label: 'pH min', type: 'number', w: 50 }, { k: 'ph_max', label: 'pH max', type: 'number', w: 50 },
  { k: 'lgs_max_pct', label: 'LGS max', q: 'percent', w: 60 },
  { k: 'wps_min_mgl', label: 'WPS min', q: 'concentration_ion', w: 80 }, { k: 'wps_max_mgl', label: 'WPS max', q: 'concentration_ion', w: 80 },
  { k: 'excess_lime_min_kgm3', label: 'Excess lime min', q: 'concentration', w: 60 }, { k: 'excess_lime_max_kgm3', label: 'Excess lime max', q: 'concentration', w: 60 },
  { k: 'kcl_min_pct', label: 'KCl min', q: 'percent', w: 60 }, { k: 'kcl_max_pct', label: 'KCl max', q: 'percent', w: 60 },
  { k: 'recommended_treatments', label: 'Recommended treatments', w: 200 }, { k: 'contingency_treatments', label: 'Contingency treatments', w: 200 },
  { k: 'operational_guidelines', label: 'Operational guidelines', w: 200 },
  { k: 'potential_risks', label: 'Potential risks', w: 200 }, { k: 'mitigations', label: 'Mitigations', w: 200 },
];
// Tables read from the programme document for each interval, shown as written there (document units).
function mudprogDetails(rev, el) {
  const rows = ((rev && rev.rows) || []).filter((r) => r.details || r.products);
  if (!rows.length) { el.innerHTML = ''; return; }
  const n = (v, d = 3) => (v === null || v === undefined || v === '' ? '' : typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: d }) : esc(v));
  const tbl = (heads, data) => `<div class="scroll" style="max-height:320px"><table class="data compact"><thead><tr>${heads.map(([h, num]) => `<th class="${num ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${data.map((r) => `<tr>${r.map((v, i) => `<td class="${heads[i][1] ? 'num' : 'wrap'}">${n(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const kv = (o) => `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:3px 16px">${Object.entries(o || {}).map(([k, v]) => `<div><span class="muted">${esc(k)}</span> <b>${v === null ? '–' : n(v)}</b></div>`).join('')}</div>`;
  const sec = (title, body) => (body ? `<h3 style="margin:14px 0 6px">${esc(title)}</h3>${body}` : '');
  el.innerHTML = `<div class="panel"><h2>Interval details from the programme document</h2><p class="hint">As written in the imported document, in its units. Open an interval to see its tables.</p>
    ${rows.map((r) => {
    const d = r.details || {}; const p = r.products || {}; const cur = p.currency || d.currency || '';
    return `<details style="border-top:1px solid var(--line);padding:8px 0"><summary style="cursor:pointer"><b>${esc(r.hole_section)}</b> · ${esc(r.mud_system || '')}${d.costs && d.costs['Total Section Cost'] != null ? ` <span class="muted">· section cost ${n(d.costs['Total Section Cost'])} ${esc(cur)}</span>` : ''}${d.pages ? ` <span class="muted">(${esc(d.pages.join(', '))})</span>` : ''}</summary>
      ${sec('Formation tops', d.lithology && d.lithology.tops.length ? tbl([['Formation'], ['Lithology'], [`MD (${d.lithology.unit || ''})`, 1], [`TVD (${d.lithology.unit || ''})`, 1]], d.lithology.tops.map((t) => [t.name, t.lithology, t.md === null ? 'not given' : t.md, t.tvd])) : '')}
      ${sec('Properties as written', d.properties_as_written ? kv(d.properties_as_written) : '')}
      ${sec(`Products${cur ? ` (${cur})` : ''}`, p.items && p.items.length ? tbl([['Product'], ['New mud (ppb)', 1], ['Maint. (ppb)', 1], ['Unit size'], ['Unit price', 1], ['Units', 1], ['Total cost', 1]],
        [...p.items.map((x) => [x.product, x.new_mud_ppb, x.maint_ppb, x.unit_size, x.unit_price, x.units, x.cost]), ...(p.total_cost != null ? [['Total products cost', '', '', '', '', '', p.total_cost]] : [])]) : '')}
      ${sec('Volume summary (bbl)', d.volume_bbl && Object.keys(d.volume_bbl).length ? kv(d.volume_bbl) : '')}
      ${sec('Solids control efficiency and dilution', d.solids_control && Object.keys(d.solids_control).length ? kv(d.solids_control) : '')}
      ${sec('Shaker and mud cleaner screens', d.screens && d.screens.length ? tbl([['Equipment'], ['Screens']], d.screens.map((x) => [x.equipment, x.screens.join(', ')])) : '')}
      ${sec('Fluid transfers', d.transfers && d.transfers.length ? tbl([['Fluid'], ['Status'], ['Unit'], ['Unit price', 1], ['Quantity (bbl)', 1], ['Cost', 1]], [...d.transfers.map((x) => [x.fluid, x.status, x.unit, x.unit_price, x.qty, x.cost]), ...(d.transfer_cost != null ? [['Total in/out mud cost', '', '', '', '', d.transfer_cost]] : [])]) : '')}
      ${sec('Offset well challenges', d.offset_challenges && d.offset_challenges.length ? `<ul>${d.offset_challenges.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '')}
      ${sec('Contingency chemicals', d.contingency && d.contingency.length ? tbl([['Product'], ['Conc. (ppb)', 1], ['Unit size'], ['Function']], d.contingency.map((x) => [x.product, x.conc_ppb, x.unit_size, x.function])) : '')}
      ${sec(`Section costs${cur ? ` (${cur})` : ''}`, d.costs ? kv(d.costs) : '')}
      ${(d.plan || []).map((l) => sec(l.title, `<ol style="margin:0;padding-left:20px">${l.items.map((x) => `<li style="margin:2px 0">${esc(x)}</li>`).join('')}</ol>`)).join('')}
    </details>`;
  }).join('')}</div>`;
}
const MP_CFG = {
  view: 's1-mudprog', title: 'Approved mud programme', crumb: 'Well management · Step 5', module: 'mudprog', rowsTitle: 'Intervals',
  api: { list: 'listMudProgrammeRevisions', get: 'getMudProgramme', current: 'currentMudProgramme', create: 'createMudProgrammeRevision', save: 'saveMudProgrammeIntervals', editApproved: 'editApprovedMudProgramme', approve: 'approveMudProgramme', del: 'deleteMudProgrammeDraft' },
  cols: MP_COLS,
  newRow: (rows = []) => { const last = rows[rows.length - 1]; return { source: 'manual', start_md_m: last ? last.end_md_m : 0, mud_system: last ? last.mud_system : null }; },
  intro: 'Ranges such as 18-24, &lt;4 or &gt;500 are read from the file into minimum and maximum values. Treatments are split into separate instructions. Separate several treatments with a semicolon.',
  below: async (rev, el0) => {
    el0.innerHTML = '<div id="mpDet"></div><div id="mpCmp"></div>';
    mudprogDetails(rev, $('#mpDet', el0));
    const el = $('#mpCmp', el0);
    const c = await call('compareProgrammes', S1.wellId);
    if (!c.available) { el.innerHTML = `<div class="panel"><h2>Comparison with the drilling programme</h2><div class="empty">${c.pddp ? 'Add the mud programme to compare.' : 'Import the drilling programme (PDDP) to compare it with the mud programme.'}</div></div>`; return; }
    el.innerHTML = `<div class="panel"><h2>Comparison with the drilling programme</h2><p class="hint">PDDP revision ${c.pddp.revision_no} (${esc(c.pddp.status)}) against mud programme revision ${c.mudprog.revision_no} (${esc(c.mudprog.status)}). Read-only: neither side is changed.</p>
      <table class="data compact"><thead><tr><th>PDDP section</th><th>${uh('Depth', 'depth')}</th><th>PDDP mud</th><th class="num">${uh('PDDP MW', 'mud_weight')}</th><th>Mud programme interval</th><th>Mud system</th><th class="num">${uh('MW range', 'mud_weight')}</th><th>Flags</th></tr></thead><tbody>
      ${c.rows.map((r) => `<tr class="${r.flags.length ? 'wrn' : ''}"><td>${esc(r.pddp.hole_section)}</td><td>${dv(r.pddp.start_md_m, 'depth', 0)}–${dv(r.pddp.td_md_m, 'depth', 0)}</td><td>${esc(r.pddp.mud_system || '')}</td><td class="num">${dv(r.pddp.mud_weight_kgm3, 'mud_weight')}</td>
        <td>${r.mudprog ? esc(r.mudprog.hole_section) : '—'}</td><td>${r.mudprog ? esc(r.mudprog.mud_system || '') : ''}</td><td class="num">${r.mudprog ? `${dv(r.mudprog.mw_min_kgm3, 'mud_weight')}–${dv(r.mudprog.mw_max_kgm3, 'mud_weight')}` : ''}</td>
        <td class="wrap">${r.flags.length ? r.flags.map((f) => `<div class="wrns">${esc(f)}</div>`).join('') : '<span class="tag extracted">matches</span>'}</td></tr>`).join('')}</tbody></table></div>`;
  },
};
s1view('s1-mudprog', (id) => revisionPage(MP_CFG, id), 's1-mudprog');

// ---------- 6. Planned directional survey ----------
const SV_COLS = [
  { k: 'md_m', label: 'MD', q: 'depth', w: 80 }, { k: 'inc_deg', label: 'Inc (deg)', type: 'number', w: 70 }, { k: 'azi_deg', label: 'Azi (deg)', type: 'number', w: 70 },
  { k: 'tvd_m', label: 'TVD', q: 'depth', w: 80 }, { k: 'northing_m', label: 'N', q: 'depth', w: 80 }, { k: 'easting_m', label: 'E', q: 'depth', w: 80 },
  { k: 'vs_m', label: 'VS', q: 'depth', w: 80 }, { k: 'dls_deg30m', label: 'DLS', q: 'dogleg', w: 60 },
  { k: 'tvdss_m', label: 'TVDSS', q: 'depth', w: 80 }, { k: 'toolface_deg', label: 'Toolface (deg)', type: 'number', w: 60 },
  { k: 'grid_east_m', label: 'Grid E', q: 'depth', w: 90 }, { k: 'grid_north_m', label: 'Grid N', q: 'depth', w: 90 },
  { k: 'latitude', label: 'Latitude', w: 120 }, { k: 'longitude', label: 'Longitude', w: 120 },
  { k: 'comment', label: 'Comments', w: 160 },
  { k: 'tvd_calc_m', label: 'TVD', q: 'depth', calc: true }, { k: 'northing_calc_m', label: 'N', q: 'depth', calc: true },
  { k: 'easting_calc_m', label: 'E', q: 'depth', calc: true }, { k: 'vs_calc_m', label: 'VS', q: 'depth', calc: true },
  { k: 'dls_calc_deg30m', label: 'DLS', q: 'dogleg', calc: true }, { k: 'build_calc_deg30m', label: 'Build', q: 'dogleg', calc: true },
  { k: 'turn_calc_deg30m', label: 'Turn', q: 'dogleg', calc: true },
];
const SV_CFG = {
  view: 's1-survey', title: 'Planned directional survey', crumb: 'Well management · Step 6', module: 'survey', rowsTitle: 'Survey stations',
  api: { list: 'listSurveyRevisions', get: 'getSurvey', current: 'currentSurvey', create: 'createSurveyRevision', save: 'saveSurveyStations', approve: 'approveSurvey', del: 'deleteSurveyDraft' },
  cols: SV_COLS,
  header: [{ k: 'vs_azimuth_deg', label: 'Vertical section azimuth (deg)', type: 'number', help: 'Leave blank to use the direction to the last station.' }],
  newRow: (rows = []) => { const last = rows[rows.length - 1]; return { source: 'manual', inc_deg: last ? last.inc_deg : 0, azi_deg: last ? last.azi_deg : 0 }; },
  intro: 'Imported values are kept as given. TVD, coordinates, vertical section, dogleg, build and turn are recalculated by the minimum curvature method and shown separately in the <span class="tag calculated">calc</span> columns.',
  viz: (rev, el) => {
    const d = (v) => (blank(v) ? null : Units.fromCanonical(v, 'depth', uu('depth')));
    const g = (v) => (blank(v) ? null : Units.fromCanonical(v, 'dogleg', uu('dogleg')));
    const r = rev.rows;
    const du = ul('depth');
    const imp = r.some((x) => !blank(x.tvd_m));
    el.innerHTML = `<div class="plots">
      ${xyPlot({ title: 'Plan view', xLabel: `Easting (${du})`, yLabel: `Northing (${du})`, equal: true, series: [{ name: 'Calculated', color: '#0f6b5c', pts: r.map((x) => [d(x.easting_calc_m), d(x.northing_calc_m)]) }, ...(r.some((x) => !blank(x.northing_m)) ? [{ name: 'Imported', color: '#c2410c', dash: true, pts: r.map((x) => [d(x.easting_m), d(x.northing_m)]) }] : [])] })}
      ${xyPlot({ title: 'Vertical section', xLabel: `Vertical section (${du})`, yLabel: `TVD (${du})`, invertY: true, series: [{ name: 'Calculated', color: '#0f6b5c', pts: r.map((x) => [d(x.vs_calc_m), d(x.tvd_calc_m)]) }, ...(imp && r.some((x) => !blank(x.vs_m)) ? [{ name: 'Imported', color: '#c2410c', dash: true, pts: r.map((x) => [d(x.vs_m), d(x.tvd_m)]) }] : [])] })}
      ${xyPlot({ title: 'Inclination', xLabel: 'Inclination (deg)', yLabel: `MD (${du})`, invertY: true, series: [{ name: 'Inclination', color: '#2563eb', pts: r.map((x) => [x.inc_deg, d(x.md_m)]) }] })}
      ${xyPlot({ title: 'Azimuth', xLabel: 'Azimuth (deg)', yLabel: `MD (${du})`, invertY: true, series: [{ name: 'Azimuth', color: '#7c3aed', pts: r.map((x) => [x.azi_deg, d(x.md_m)]) }] })}
      ${xyPlot({ title: 'Dogleg severity', xLabel: `DLS (${ul('dogleg')})`, yLabel: `MD (${du})`, invertY: true, series: [{ name: 'Calculated', color: '#0f6b5c', pts: r.map((x) => [g(x.dls_calc_deg30m), d(x.md_m)]) }, ...(r.some((x) => !blank(x.dls_deg30m)) ? [{ name: 'Imported', color: '#c2410c', dash: true, pts: r.map((x) => [g(x.dls_deg30m), d(x.md_m)]) }] : [])] })}
    </div>`;
  },
  below: async (rev, el) => {
    el.innerHTML = '<div id="svActual"></div><div id="svMeta"></div><div id="svNa"></div>';
    await actualSurveyPanel($('#svActual', el), S1.wellId);
    surveyDetails(rev, $('#svMeta', el));
    await naPanel('survey', $('#svNa', el), 'a vertical well with no directional plan');
  },
};

// Actual survey while drilling, compared station by station with the planned survey at the same MD.
async function actualSurveyPanel(el, wellId) {
  if (!el || !wellId) return;
  const a = await call('actualSurvey', wellId);
  const d = (v) => (blank(v) ? null : Units.fromCanonical(v, 'depth', uu('depth')));
  const du = ul('depth');
  const f = (v, dd = 1) => { if (blank(v)) return ''; const x = Units.fromCanonical(v, 'depth', uu('depth')); return Math.abs(x) < 0.5 * 10 ** -dd ? '0' : dv(v, 'depth', dd); };
  const sgn = (v, pos, neg) => (blank(v) ? '' : `${dv(Math.abs(v), 'depth', 1)} ${v >= 0 ? pos : neg}`);
  const ang = (v) => (blank(v) ? '' : `${v > 0 ? '+' : ''}${Number(v).toFixed(2)}`);
  const sm = a.summary;
  const vsAz = (a.plan && a.plan.vs_azimuth_deg !== null && a.plan.vs_azimuth_deg !== undefined ? a.plan.vs_azimuth_deg : (() => { const p = a.planned[a.planned.length - 1]; return p ? Math.atan2(p.easting_calc_m, p.northing_calc_m) * 180 / Math.PI : 0; })()) * Math.PI / 180;
  const vs = (n, e) => n * Math.cos(vsAz) + e * Math.sin(vsAz);
  const comp = a.rows.filter((r) => r.plan);
  el.innerHTML = `<div class="panel"><div class="toolbar" style="margin-bottom:6px"><h2 style="margin:0">Actual survey and deviation from plan</h2><span class="spacer"></span>
      <button class="btn" id="asTpl">Download template</button>${can('edit') ? '<button class="btn primary" id="asImp">Import actual survey</button>' : ''}${can('edit') && sm.stations ? '<button class="btn danger" id="asDel">Delete actual survey</button>' : ''}</div>
    <p class="hint">Stations from the MWD / gyro survey file are added to the well's actual survey (a station at the same MD is replaced). Positions are worked out by minimum curvature and compared with the ${a.plan ? `planned survey (revision ${esc(a.plan.revision_no)}, ${esc(a.plan.status)})` : 'planned survey'} at the same MD.</p>
    <div class="formrow" style="align-items:flex-end">${fld({ k: 'tol', label: 'Tolerance: distance from plan', type: 'number', q: 'depth', ro: !can('edit'), help: a.tolerance_default ? 'Default value: set your own.' : '' }, a.tolerance_m)}</div>
    ${sm.stations ? `<div class="kpis" style="margin:8px 0">${kpi('Stations', sm.stations, `${sm.compared} compared with the plan`)}${kpi('Out of tolerance', `<span class="${sm.out ? 'neg' : ''}">${sm.out}</span>`)}
      ${sm.worst ? kpi('Largest deviation', esc(fmtQ(sm.worst.d_3d_m, 'depth', 1)), `at MD ${esc(f(sm.worst.md_m, 0))}`) : ''}
      ${sm.last ? kpi('Last station', esc(fmtQ(sm.last.d_3d_m, 'depth', 1)), `MD ${esc(f(sm.last.md_m, 0))} · ${esc(sgn(sm.last.d_tvd_m, 'deeper', 'shallower'))} · ${esc(sgn(sm.last.d_right_m, 'right', 'left'))}`) : ''}</div>` : '<div class="empty">No actual survey yet. Import the survey file sent from the rig (Excel or CSV).</div>'}
    ${a.issues.length ? issuesList(a.issues) : ''}
    ${sm.stations ? `<div class="plots">
      ${xyPlot({ title: 'Plan view', xLabel: `Easting (${du})`, yLabel: `Northing (${du})`, equal: true, series: [{ name: 'Planned', color: '#0f6b5c', pts: a.planned.map((x) => [d(x.easting_calc_m), d(x.northing_calc_m)]) }, { name: 'Actual', color: '#c2410c', pts: a.rows.map((x) => [d(x.easting_calc_m), d(x.northing_calc_m)]) }] })}
      ${xyPlot({ title: 'Vertical section', xLabel: `Vertical section (${du})`, yLabel: `TVD (${du})`, invertY: true, series: [{ name: 'Planned', color: '#0f6b5c', pts: a.planned.map((x) => [d(vs(x.northing_calc_m, x.easting_calc_m)), d(x.tvd_calc_m)]) }, { name: 'Actual', color: '#c2410c', pts: a.rows.map((x) => [d(vs(x.northing_calc_m, x.easting_calc_m)), d(x.tvd_calc_m)]) }] })}
      ${xyPlot({ title: 'Distance from plan', xLabel: `Distance (${du})`, yLabel: `MD (${du})`, invertY: true, series: [{ name: 'Distance from plan', color: '#c2410c', pts: comp.map((x) => [d(x.d_3d_m), d(x.md_m)]) }, { name: 'Tolerance', color: '#9aa5b0', pts: comp.length ? [[d(a.tolerance_m), d(comp[0].md_m)], [d(a.tolerance_m), d(comp[comp.length - 1].md_m)]] : [] }] })}
    </div>
    <div class="scroll" style="max-height:520px"><table class="data compact" id="asTable"><thead><tr><th class="num">${uh('MD', 'depth')}</th><th class="num">Inc (deg)</th><th class="num">Azi (deg)</th><th class="num">${uh('TVD', 'depth')}</th><th class="num">${uh('N', 'depth')}</th><th class="num">${uh('E', 'depth')}</th>
      <th class="num">Plan inc</th><th class="num">Plan azi</th><th class="num">${uh('Plan TVD', 'depth')}</th><th class="num">Δ inc</th><th class="num">Δ azi</th><th class="num">${uh('Δ TVD', 'depth')}</th><th class="num">${uh('Right (+) / left (−)', 'depth')}</th><th class="num">${uh('Horizontal', 'depth')}</th><th class="num">${uh('Distance from plan', 'depth')}</th><th>Status</th><th>Comment</th></tr></thead>
      <tbody>${a.rows.map((r) => `<tr class="${r.out ? 'wrn' : ''}" data-md="${r.md_m}"><td class="num">${f(r.md_m)}</td><td class="num">${Number(r.inc_deg).toFixed(2)}</td><td class="num">${Number(r.azi_deg).toFixed(2)}</td><td class="num">${f(r.tvd_calc_m)}</td><td class="num">${f(r.northing_calc_m)}</td><td class="num">${f(r.easting_calc_m)}</td>
        ${r.plan ? `<td class="num">${r.plan.inc_deg.toFixed(2)}</td><td class="num">${r.plan.azi_deg.toFixed(2)}</td><td class="num">${f(r.plan.tvd_m)}</td><td class="num">${ang(r.d_inc_deg)}</td><td class="num">${ang(r.d_azi_deg)}</td><td class="num">${f(r.d_tvd_m)}</td><td class="num">${f(r.d_right_m)}</td><td class="num">${f(r.d_horiz_m)}</td><td class="num"><b>${f(r.d_3d_m)}</b></td>
          <td>${r.out ? '<span class="badge bad">Out of tolerance</span>' : '<span class="badge ok">Within tolerance</span>'}</td>`
          : `<td colspan="9" class="muted">${r.beyond ? 'Below the planned TD' : a.planned.length ? 'Above the first planned station' : 'No planned survey'}</td><td></td>`}<td>${esc(r.comment || '')}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <p class="hint">Deviation at the same MD: the planned point is placed on the minimum-curvature arc between planned stations. Δ = actual − plan (Δ TVD positive = deeper than plan). Right / left is the horizontal offset across the planned direction. Distance from plan = √(horizontal² + Δ TVD²).</p></div>`;
  const redraw = () => actualSurveyPanel(el, wellId);
  $('#asTpl', el).onclick = () => downloadTemplate('survey_actual', wellId);
  if ($('#asImp', el)) $('#asImp', el).onclick = () => openImport('survey_actual', { wellId, title: 'Import actual directional survey', onDone: redraw });
  if ($('#asDel', el)) $('#asDel', el).onclick = async () => { if (!askDelete(`all ${sm.stations} stations of the actual survey`)) return; await call('deleteActualSurvey', wellId); toast('Actual survey deleted'); redraw(); };
  const tol = $('[data-k="tol"]', el);
  if (tol && can('edit')) tol.onchange = async () => { await call('setActualSurveyTolerance', wellId, readFields(tol.parentElement).tol); redraw(); };
}
// Report details read with an imported wellpath report: header values (operator, datum, magnetic model...)
// and its tables (location, hole and casing sections, targets, survey programme). Shown as imported.
function surveyDetails(rev, el) {
  const meta = rev && rev.meta;
  if (!meta || (!(meta.info || []).length && !Object.keys(meta.tables || {}).length)) { el.innerHTML = ''; return; }
  const cell = (v) => (typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 6 }) : esc(v ?? ''));
  const table = (name, rows) => {
    const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    return `<h3 style="margin:14px 0 6px">${esc(name)}</h3><div class="scroll" style="max-height:260px"><table class="data compact"><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td class="${typeof r[c] === 'number' ? 'num' : ''}">${cell(r[c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  };
  el.innerHTML = `<div class="panel"><h2>Wellpath report details</h2><p class="hint">As given in the imported file${meta.section_azimuth_deg != null ? `. Its vertical section azimuth (${cell(meta.section_azimuth_deg)}°) is used for the vertical section` : ''}.</p>
    ${(meta.info || []).length ? `<div class="kv" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:4px 18px">${meta.info.map(([k, v]) => `<div><span class="muted">${esc(k)}</span> <b>${cell(v)}</b></div>`).join('')}</div>` : ''}
    ${Object.entries(meta.tables || {}).filter(([, rows]) => rows.length).map(([n, rows]) => table(n, rows)).join('')}</div>`;
}
s1view('s1-survey', (id) => revisionPage(SV_CFG, id), 's1-survey');

// ---------- 10. Formations ----------
let LITHS = [];
const FM_COLS = () => [
  { k: 'formation_code', label: 'ID', w: 60 }, { k: 'name', label: 'Formation', w: 130 },
  { k: 'top_md_m', label: 'Top', q: 'depth', w: 80 }, { k: 'base_md_m', label: 'Base', q: 'depth', w: 80 },
  { k: 'thickness_m', label: 'Thickness', q: 'depth', calc: true },
  { k: 'lithology_id', label: 'Lithology', type: 'select', options: LITHS.map((l) => [l.id, l.name]), w: 120 },
  { k: 'lithology_text', label: 'Lithology as given', w: 120 }, { k: 'description', label: 'Geological description', w: 180 },
  { k: 'challenges', label: 'Expected drilling challenges', w: 180 }, { k: 'expected_mud_system', label: 'Expected mud system', w: 120 },
  { k: 'remarks', label: 'Remarks', w: 160 },
];
const FM_CFG = {
  view: 's1-formations', title: 'Formation database', crumb: 'Well management · Step 10', module: 'formations', rowsTitle: 'Formations',
  api: { list: 'listFormationRevisions', get: 'getFormationSet', current: 'currentFormationSet', create: 'createFormationRevision', save: 'saveFormations', approve: 'approveFormations', del: 'deleteFormationDraft' },
  get cols() { return FM_COLS(); },
  newRow: (rows = []) => { const last = rows[rows.length - 1]; return { source: 'manual', top_md_m: last ? last.base_md_m : null }; },
  intro: 'Three ways in: extract from the imported PDDP, import formation tops from Excel, or enter them here. A missing base is taken from the next formation top.',
  viz: (rev, el) => {
    el.innerHTML = `<div class="split wide-left"><div class="panel"><h2>Formation column · revision ${rev.revision_no}</h2>${formationColumn(rev.rows)}</div>
      <div class="panel"><h2>Lithology legend</h2>${lithLegend(LITHS)}${can('edit') ? '<button class="btn sm" id="liths" style="margin-top:10px">Edit lithologies</button>' : ''}</div></div>`;
    if ($('#liths', el)) $('#liths', el).onclick = lithDialog;
  },
};
async function lithDialog() {
  const list = await call('listLithologies');
  const pats = ['solid', 'dots', 'dash', 'dotdash', 'brick', 'brick-slant', 'brick-dash', 'hatch', 'cross', 'circles', 'v'];
  const row = (l = {}) => `<tr data-id="${l.id || ''}"><td><input data-k="name" value="${esc(l.name || '')}"></td><td><input data-k="color" type="color" value="${esc(l.color || '#cccccc')}" style="width:60px;padding:0"></td><td><select data-k="pattern">${opt(pats, l.pattern || 'solid')}</select></td></tr>`;
  openModal({
    title: 'Lithologies', size: 'small',
    body: `<table class="edit compact" id="lt"><thead><tr><th>Name</th><th>Colour</th><th>Pattern</th></tr></thead><tbody>${list.map(row).join('')}${row()}</tbody></table>`,
    buttons: [{ label: 'Cancel' }, {
      label: 'Save', cls: 'primary',
      onClick: async (m) => {
        for (const tr of $$('#lt tbody tr', m.body)) {
          const v = readFields(tr); const id = Number(tr.dataset.id) || null;
          const before = list.find((l) => l.id === id);
          if (!v.name) continue;
          if (before && before.name === v.name && before.color === v.color && before.pattern === v.pattern) continue;
          await call('saveLithology', { id, ...v });
        }
        toast('Lithologies saved'); go('s1-formations');
      },
    }],
  });
}
s1view('s1-formations', async (id) => {
  LITHS = await call('listLithologies');
  const rev = await revisionPage(FM_CFG, id);
  const bar = $('#s1body .toolbar');
  if (!bar || !can('edit')) return;
  bar.insertAdjacentHTML('beforeend', '<button class="btn" id="extract">Extract from PDDP</button>');
  $('#extract').onclick = async () => {
    const ex = await call('extractFormationsFromPddp', S1.wellId);
    openModal({
      title: 'Formations found in the drilling programme', size: 'medium',
      body: `<div class="notice ${ex.approximate ? 'warn' : 'info'}">${esc(ex.source)}.${ex.approximate ? ' Depths come from the hole sections, so check them against the geological prognosis.' : ''}</div>
        ${dataTable([{ k: 'name', label: 'Formation' }, { k: 'top_md_m', label: 'Top', q: 'depth' }, { k: 'base_md_m', label: 'Base', q: 'depth' }, { k: 'lithology_text', label: 'Lithology' }, { k: 'remarks', label: 'Remarks', cls: 'wrap' }], ex.rows, { cls: 'data compact' })}
        <p class="hint">These rows go into a new draft revision for you to check and complete. Nothing is approved automatically.</p>`,
      buttons: [{ label: 'Cancel' }, {
        label: 'Create draft from these', cls: 'primary',
        onClick: async () => {
          const draft = (await call('listFormationRevisions', S1.wellId)).find((r) => r.status === 'Draft');
          const newId = draft ? draft.id : await call('createFormationRevision', S1.wellId, { source: 'extracted', title: ex.source });
          if (draft && !confirm(`Replace the rows of draft revision ${draft.revision_no} with the extracted formations?`)) return false;
          await call('saveFormations', newId, ex.rows);
          toast('Draft created from the PDDP'); go('s1-formations', newId);
          return true;
        },
      }],
    });
  };
  void rev;
}, 's1-formations');
