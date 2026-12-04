'use strict';
/* global $, esc, call, can, toast, main, s1view, loadUnits, dn, cv, ul, downloadBytes, state, go */
// GENERATE DMR (a tab of the daily report, after RECAP): the daily report in the company's Excel format, the WBM or
// the OBM layout by the report's mud type. Everything comes from the daily report; this page holds the few things
// the format has that the report does not: project ID, pump pressure and BHCT. The remarks come from 17.0 User
// remarks and the charges from 18.0 Daily service charges of the daily report. The workbook is made by src/stage2/dmr.js.

s1view('s2-dmr', async (o = {}) => {
  const id = o.id || (state.repArg && state.repArg.id);
  if (!id) { main.innerHTML = '<div class="panel empty">Save the daily report first: the DMR is made from a saved report.</div>'; return; }
  const d = await call('getDmr', id);
  await loadUnits();
  const ro = !can('edit');
  let format = '';
  const dirty = () => { if (!ro) state.dirty = true; };
  const has = (k) => String(d[k] || '').trim().length > 0;
  const nEng = d.engineering.length; const nSvc = d.services.length;

  main.innerHTML = `<div class="page-head"><div><div class="crumb">Daily report · GENERATE DMR</div><h1>Generate DMR</h1></div><span class="spacer"></span>
      ${ro ? '' : '<button class="btn" id="dmSave">Save</button>'}<button class="btn primary" id="dmGen">Generate DMR (Excel)</button></div>
    <div class="notice info">Report #${esc(d.report.report_no)} · ${esc(d.report.report_date)} · ${esc(d.report.well_name || '')}. The DMR is filled from this daily report
      (header, drill string, casing, bit, volumes, mud checks, products, hydraulics, pumps, solids control, remarks, service charges, costs) in oilfield units.
      ${d.carried ? 'The project ID is carried from the previous report: check it.' : ''}</div>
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
    <div class="panel"><h3>From the daily report</h3>
      <table class="data compact"><tbody>
        <tr><td>17.0 User remarks: fluid treatment remarks</td><td>${has('treatment') ? 'Entered' : '<span class="muted">Empty</span>'}</td><td><button class="btn sm" data-go="ur">Open</button></td></tr>
        <tr><td>17.0 User remarks: daily operational remarks</td><td>${has('comments') ? 'Entered' : '<span class="muted">Empty</span>'}</td><td><button class="btn sm" data-go="ur">Open</button></td></tr>
        <tr><td>18.0 Daily service charges: mud engineer service</td><td>${nEng ? `${nEng} line${nEng > 1 ? 's' : ''}` : '<span class="muted">None</span>'}</td><td><button class="btn sm" data-go="sc">Open</button></td></tr>
        <tr><td>18.0 Daily service charges: daily services</td><td>${nSvc ? `${nSvc} line${nSvc > 1 ? 's' : ''}` : '<span class="muted">None</span>'}</td><td><button class="btn sm" data-go="sc">Open</button></td></tr>
      </tbody></table>
      <p class="muted small">The inventory page lists only the products with stock at the end of the day or received, used or returned today, and only the pits that hold fluid or had a movement today.</p></div>
    <div id="dmMsg"></div>`;

  $('#dmFmt').onchange = (e) => { format = e.target.value; };
  ['#dmProj', '#dmPp', '#dmBhct'].forEach((s) => { $(s).addEventListener('input', dirty); });
  main.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => go('report', { id, tab: b.dataset.go }); });

  const payload = () => ({
    project_id: $('#dmProj').value, pump_pressure_kpa: cv($('#dmPp').value, 'pressure'), bhct_c: cv($('#dmBhct').value, 'temperature'),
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
