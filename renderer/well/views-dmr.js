'use strict';
/* global $, $$, esc, call, can, toast, main, s1view, loadUnits, dn, cv, ul, downloadBytes, state */
// GENERATE DMR (a tab of the daily report, after RECAP): the daily report in the company's Excel format, the WBM or
// the OBM layout by the report's mud type. Everything comes from the daily report; this page holds the few things
// the format has that the report does not: project ID, recommended treatment, operational comments, pump pressure,
// BHCT, and the engineering and services charges. The workbook is made by src/stage2/dmr.js.

s1view('s2-dmr', async (o = {}) => {
  const id = o.id || (state.repArg && state.repArg.id);
  if (!id) { main.innerHTML = '<div class="panel empty">Save the daily report first: the DMR is made from a saved report.</div>'; return; }
  const d = await call('getDmr', id);
  await loadUnits();
  const ro = !can('edit');
  const cur = d.currency || '';
  const lines = { engineering: d.engineering.map((l) => ({ ...l })), services: d.services.map((l) => ({ ...l })) };
  const MAX = { engineering: 5, services: 9 };
  let format = '';
  const dirty = () => { if (!ro) state.dirty = true; };

  main.innerHTML = `<div class="page-head"><div><div class="crumb">Daily report · GENERATE DMR</div><h1>Generate DMR</h1></div><span class="spacer"></span>
      ${ro ? '' : '<button class="btn" id="dmSave">Save</button>'}<button class="btn primary" id="dmGen">Generate DMR (Excel)</button></div>
    <div class="notice info">Report #${esc(d.report.report_no)} · ${esc(d.report.report_date)} · ${esc(d.report.well_name || '')}. The DMR is filled from this daily report
      (header, drill string, casing, bit, volumes, mud checks, products, hydraulics, pumps, solids control, costs) in oilfield units.
      ${d.carried ? 'Project ID and charges are carried from the previous report: check them.' : ''}</div>
    <div class="panel">
      <div class="toolbar" style="gap:12px;align-items:flex-end;flex-wrap:wrap">
        <div class="field"><label>Format</label><select id="dmFmt">
          <option value="">${esc(d.format)} (from the mud type${d.fluid_type ? `: ${esc(d.fluid_type)}` : ''})</option>
          <option value="WBM">WBM</option><option value="OBM">OBM</option></select></div>
        <div class="field"><label>Project ID</label><input id="dmProj" value="${esc(d.project_id || '')}" ${ro ? 'readonly' : ''}></div>
        <div class="field"><label>Pump pressure</label><span class="qty"><input id="dmPp" type="number" step="any" min="0" value="${esc(dn(d.pump_pressure_kpa, 'pressure'))}" ${ro ? 'readonly' : ''}><span class="u">${esc(ul('pressure'))}</span></span></div>
        <div class="field"><label>BHCT</label><span class="qty"><input id="dmBhct" type="number" step="any" value="${esc(dn(d.bhct_c, 'temperature'))}" ${ro ? 'readonly' : ''}><span class="u">${esc(ul('temperature'))}</span></span></div>
      </div>
    </div>
    <div class="panel"><div class="toolbar"><h3 style="margin:0">Recommended treatment</h3><span class="spacer"></span>${ro ? '' : '<button class="btn sm" data-fill="treatment">Fill from report</button>'}</div>
      <textarea id="dmTreat" rows="7" style="width:100%" ${ro ? 'readonly' : ''} placeholder="Products added, treatment plan for the next 24 hours…">${esc(d.treatment || '')}</textarea></div>
    <div class="panel"><div class="toolbar"><h3 style="margin:0">Operational comments</h3><span class="spacer"></span>${ro ? '' : '<button class="btn sm" data-fill="comments">Fill from report</button>'}</div>
      <textarea id="dmComm" rows="9" style="width:100%" ${ro ? 'readonly' : ''} placeholder="Rig activities, operations for the next 24 hours…">${esc(d.comments || '')}</textarea></div>
    <div class="panel"><h3>Engineering charges</h3><div id="dmEng"></div></div>
    <div class="panel"><h3>Services</h3><div id="dmSvc"></div></div>
    <div id="dmMsg"></div>`;

  function table(kind) {
    const el = $(kind === 'engineering' ? '#dmEng' : '#dmSvc');
    const ls = lines[kind];
    const money = (v) => (v === null || v === undefined || v === '' ? '' : Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    el.innerHTML = `<table class="edit compact"><thead><tr><th>Description</th><th class="num">${kind === 'engineering' ? 'Days' : 'Qty'}</th><th class="num">Rate${cur ? ` (${esc(cur)})` : ''}</th><th class="num">Cost${cur ? ` (${esc(cur)})` : ''}</th>${ro ? '' : '<th></th>'}</tr></thead><tbody>
      ${ls.map((l, i) => `<tr>
        <td><input data-k="${kind}" data-i="${i}" data-f="description" value="${esc(l.description || '')}" placeholder="${kind === 'engineering' ? 'e.g. Mud Supervisor-1' : 'e.g. Solids control package'}" ${ro ? 'readonly' : ''}></td>
        <td><input data-k="${kind}" data-i="${i}" data-f="qty" type="number" step="any" min="0" value="${esc(l.qty ?? '')}" ${ro ? 'readonly' : ''}></td>
        <td><input data-k="${kind}" data-i="${i}" data-f="rate" type="number" step="any" min="0" value="${esc(l.rate ?? '')}" ${ro ? 'readonly' : ''}></td>
        <td class="num" data-cost="${kind}-${i}">${money(l.qty !== null && l.qty !== '' && l.rate !== null && l.rate !== '' ? Number(l.qty) * Number(l.rate) : '')}</td>
        ${ro ? '' : `<td><button class="btn sm danger" data-del="${kind}" data-i="${i}" title="Remove">✕</button></td>`}</tr>`).join('')}
      ${ls.length ? '' : `<tr><td colspan="5" class="muted">No ${kind} lines.</td></tr>`}
      </tbody></table>
      ${ro || ls.length >= MAX[kind] ? '' : `<button class="btn sm" data-add="${kind}">+ Add line</button>`} <span class="muted">The format has ${MAX[kind]} rows.</span>`;
    $$('input[data-k]', el).forEach((inp) => {
      inp.oninput = () => {
        const l = lines[inp.dataset.k][Number(inp.dataset.i)];
        const fld = inp.dataset.f;
        l[fld] = fld === 'description' ? inp.value : inp.value === '' ? null : Number(inp.value);
        const c = $(`[data-cost="${inp.dataset.k}-${inp.dataset.i}"]`, el);
        if (c) c.textContent = l.qty !== null && l.rate !== null && l.qty !== undefined && l.rate !== undefined ? money(l.qty * l.rate) : '';
        dirty();
      };
    });
    $$('[data-del]', el).forEach((b) => { b.onclick = () => { lines[b.dataset.del].splice(Number(b.dataset.i), 1); dirty(); table(kind); }; });
    $$('[data-add]', el).forEach((b) => { b.onclick = () => { lines[kind].push({ description: '', qty: null, rate: null }); dirty(); table(kind); }; });
  }
  table('engineering'); table('services');

  $('#dmFmt').onchange = (e) => { format = e.target.value; };
  ['#dmProj', '#dmPp', '#dmBhct', '#dmTreat', '#dmComm'].forEach((s) => { $(s).addEventListener('input', dirty); });
  $$('[data-fill]').forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.fill;
      const ta = $(k === 'treatment' ? '#dmTreat' : '#dmComm');
      const txt = (d.suggest && d.suggest[k]) || '';
      if (!txt) { toast(k === 'treatment' ? 'No products or fluid movements on this report.' : 'No time breakdown on this report.', true); return; }
      ta.value = ta.value.trim() ? `${ta.value.replace(/\s+$/, '')}\n${txt}` : txt;
      dirty();
    };
  });

  const payload = () => ({
    project_id: $('#dmProj').value, treatment: $('#dmTreat').value, comments: $('#dmComm').value,
    pump_pressure_kpa: cv($('#dmPp').value, 'pressure'), bhct_c: cv($('#dmBhct').value, 'temperature'),
    engineering: lines.engineering.filter((l) => String(l.description || '').trim() || l.qty !== null || l.rate !== null),
    services: lines.services.filter((l) => String(l.description || '').trim() || l.qty !== null || l.rate !== null),
  });
  async function save() {
    await call('saveDmr', id, payload());
    state.dirty = false;
  }
  if ($('#dmSave')) {
    $('#dmSave').onclick = async () => {
      try { await save(); toast('DMR details saved'); } catch (err) { toast(err.message, true); }
    };
  }
  $('#dmGen').onclick = async () => {
    const btn = $('#dmGen'); btn.disabled = true; btn.textContent = 'Generating…';
    const msg = $('#dmMsg');
    try {
      if (!ro) await save();
      const r = await call('generateDmr', id, { format: format || null });
      downloadBytes(r.bytes, r.filename);
      msg.innerHTML = `<div class="notice ${r.warnings.length ? 'warn' : 'ok'}">${esc(r.format)} DMR saved as <b>${esc(r.filename)}</b>.${r.warnings.length ? `<ul>${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}</div>`;
      toast('DMR generated');
    } catch (err) {
      msg.innerHTML = `<div class="notice">${esc(err.message)}</div>`;
      toast(err.message, true);
    } finally { btn.disabled = false; btn.textContent = 'Generate DMR (Excel)'; }
  };
}, 'reports');
