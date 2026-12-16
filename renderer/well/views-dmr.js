'use strict';
/* global $, $$, esc, call, can, toast, main, s1view, loadUnits, dn, cv, ul, downloadBytes, state, go, openModal, dayNav */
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
  // Build 82: how the second fluid of 10.0 is printed (the last choice is kept on this computer).
  let fluid2 = ['page', 'columns', 'none'].includes(localStorage.getItem('dmr.fluid2')) ? localStorage.getItem('dmr.fluid2') : 'page';
  const dirty = () => { if (!ro) state.dirty = true; };
  const has = (k) => String(d[k] || '').trim().length > 0;
  const nEng = d.engineering.length; const nSvc = d.services.length;

  main.innerHTML = `<div class="page-head"><div><div class="crumb">Daily report · GENERATE DMR</div><h1>Generate DMR</h1></div><span class="spacer"></span><div id="dmDay"></div>
      ${ro ? '' : '<button class="btn" id="dmSave">Save</button>'}<button class="btn primary" id="dmGen">Generate DMR</button></div>
    <div class="notice info">Report #${esc(d.report.report_no)} · ${esc(d.report.report_date)} · ${esc(d.report.well_name || '')}. The DMR is filled from this daily report
      (header, drill string, casing, bit, volumes, mud checks, products, hydraulics, pumps, solids control, remarks, service charges, costs) in oilfield units.
      ${d.carried ? 'The project ID is carried from the previous report: check it.' : ''}</div>
    <div class="panel">
      <div class="toolbar" style="gap:12px;align-items:flex-end;flex-wrap:wrap">
        <div class="field"><label>Format</label><select id="dmFmt">
          <option value="">${esc(d.format)} (from the mud type${d.fluid_type ? `: ${esc(d.fluid_type)}` : ''})</option>
          <option value="WBM">WBM</option><option value="OBM">OBM</option></select></div>
        ${d.fluid2 ? `<div class="field"><label title="10.0 Mud properties has a second fluid: ${esc(d.fluid2.fluid_type)}, ${d.fluid2.checks} check${d.fluid2.checks > 1 ? 's' : ''}">Second fluid (${esc(d.fluid2.fluid_type)})</label><select id="dmF2">
          <option value="page" ${fluid2 === 'page' ? 'selected' : ''}>On its own DMR page (${esc(d.fluid2.format)} layout)</option>
          <option value="columns" ${fluid2 === 'columns' ? 'selected' : ''}>In the free check columns of the DMR</option>
          <option value="none" ${fluid2 === 'none' ? 'selected' : ''}>Not printed</option></select></div>` : ''}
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
      <p class="muted small">Generate DMR shows the report as it will print (the DMR and the inventory page; with a second fluid in 10.0, its DMR page too) before you save it as Excel. The inventory page lists the products used today first, then the products in stock, then the other products of the well; and the pits that hold fluid or had a movement today.</p></div>
    <div id="dmMsg"></div>`;

  // Build 89: switch to the DMR of another day (the report tabs follow the chosen report).
  dayNav($('#dmDay'), d.report.well_id, id, (rid) => {
    if (state.dirty && !confirm('You have unsaved changes on this page. Leave without saving?')) return;
    state.dirty = false;
    state.repArg = { ...(state.repArg || {}), id: rid };
    go('s2-dmr', { id: rid, wellId: d.report.well_id });
  });
  $('#dmFmt').onchange = (e) => { format = e.target.value; };
  if ($('#dmF2')) $('#dmF2').onchange = (e) => { fluid2 = e.target.value; localStorage.setItem('dmr.fluid2', fluid2); };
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
  // Saves the workbook the preview shows.
  async function saveExcel() {
    const msg = $('#dmMsg');
    const r = await call('generateDmr', id, { format: format || null, fluid2 });
    downloadBytes(r.bytes, r.filename);
    msg.innerHTML = `<div class="notice ${r.warnings.length ? 'warn' : 'ok'}">${esc(r.format)} DMR saved as <b>${esc(r.filename)}</b>.${r.warnings.length ? `<ul>${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}</div>`;
    toast('DMR generated');
  }
  // Generate DMR: the report as it will print (both pages), then Save as Excel.
  $('#dmGen').onclick = async () => {
    const btn = $('#dmGen'); btn.disabled = true; btn.textContent = 'Preparing the preview…';
    const msg = $('#dmMsg');
    try {
      if (!ro) await save();
      const p = await call('previewDmr', id, { format: format || null, fluid2 });
      let page = 0; let zoom = 'fit';
      openModal({
        title: `DMR preview · ${p.format}${p.fluid2 && p.fluid2.mode !== 'none' ? ` + ${p.fluid2.fluid_type}` : ''} · ${p.filename}`, size: 'dmr-prev',
        body: `<div class="dmr-prev-bar"><div class="seg">${p.pages.map((pg, i) => `<button type="button" class="btn sm ${i ? '' : 'on'}" data-pg="${i}">${esc(pg.name)}</button>`).join('')}</div>
            <span class="spacer"></span><label class="muted small">Zoom <select data-zoom><option value="fit">Fit to width</option><option value="0.75">75 %</option><option value="1">100 %</option><option value="1.25">125 %</option><option value="1.5">150 %</option></select></label></div>
          ${p.warnings.length ? `<div class="notice warn"><ul>${p.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
          <div class="dmr-prev-view"><div class="dmr-prev-scale"></div></div>`,
        buttons: [{ label: 'Close' }, 'spacer', { label: 'Save as Excel', cls: 'primary', onClick: async () => { await saveExcel(); } }],
        onOpen: (m) => {
          const view = $('.dmr-prev-view', m.body); const sc = $('.dmr-prev-scale', m.body);
          const draw = () => {
            const pg = p.pages[page];
            sc.innerHTML = pg.html;
            const s = zoom === 'fit' ? Math.min(1.5, (view.clientWidth - 24) / pg.width) : Number(zoom);
            const inner = sc.firstElementChild;
            inner.style.transform = `scale(${s})`; inner.style.transformOrigin = '0 0';
            sc.style.width = `${pg.width * s}px`; sc.style.height = `${pg.height * s}px`;
            $$('[data-pg]', m.body).forEach((b) => b.classList.toggle('on', Number(b.dataset.pg) === page));
          };
          $$('[data-pg]', m.body).forEach((b) => { b.onclick = () => { page = Number(b.dataset.pg); draw(); view.scrollTop = 0; }; });
          $('[data-zoom]', m.body).onchange = (e) => { zoom = e.target.value; draw(); };
          requestAnimationFrame(draw);
        },
      });
      msg.innerHTML = '';
    } catch (err) {
      msg.innerHTML = `<div class="notice">${esc(err.message)}</div>`;
      toast(err.message, true);
    } finally { btn.disabled = false; btn.textContent = 'Generate DMR'; }
  };
}, 'reports');
