'use strict';
/* global $, $$, esc, can, toast, secHead */
// 17.0 User remarks and 18.0 Daily service charges (sections of the daily report). They are saved with the report
// (src/stage2/dmr.js saveDmr) and go into GENERATE DMR: the fluid treatment remarks and the daily operational remarks
// into the remarks boxes, the mud engineer service and daily services lines into the charges and the inventory page.
// dm: { treatment, comments, engineering: [], services: [], suggest, currency, carried, sub }.

const DMR_MAX = { engineering: 5, services: 9 };

function remarksTab(body, dm, cb) {
  const ro = !can('edit');
  body.innerHTML = `${secHead('ur', '<span class="muted sec-sub">Printed in the remarks of GENERATE DMR</span>')}
    <div class="panel flat"><div class="toolbar"><h3 style="margin:0">Fluid treatment remarks</h3><span class="spacer"></span>${ro ? '' : '<button class="btn sm" data-fill="treatment">Fill from report</button>'}</div>
      <textarea id="urTreat" rows="8" style="width:100%" ${ro ? 'readonly' : ''} placeholder="Products added, treatment plan for the next 24 hours…">${esc(dm.treatment || '')}</textarea></div>
    <div class="panel flat"><div class="toolbar"><h3 style="margin:0">Daily operational remarks</h3><span class="spacer"></span>${ro ? '' : '<button class="btn sm" data-fill="comments">Fill from report</button>'}</div>
      <textarea id="urComm" rows="10" style="width:100%" ${ro ? 'readonly' : ''} placeholder="Rig activities, operations for the next 24 hours…">${esc(dm.comments || '')}</textarea></div>
    <ul class="hint"><li>"Fill from report" adds the products added and fluid moved (13.0, 14.0) or the time breakdown (9.0) of this report.</li></ul>`;
  $('#urTreat', body).addEventListener('input', (e) => { dm.treatment = e.target.value; cb.changed(); });
  $('#urComm', body).addEventListener('input', (e) => { dm.comments = e.target.value; cb.changed(); });
  $$('[data-fill]', body).forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.fill;
      const ta = $(k === 'treatment' ? '#urTreat' : '#urComm', body);
      const txt = (dm.suggest && dm.suggest[k]) || '';
      if (!txt) { toast(k === 'treatment' ? 'No products or fluid movements on this report.' : 'No time breakdown on this report.', true); return; }
      ta.value = ta.value.trim() ? `${ta.value.replace(/\s+$/, '')}\n${txt}` : txt;
      dm[k] = ta.value; cb.changed();
    };
  });
}

function chargesTab(body, dm, cb) {
  const ro = !can('edit');
  const cur = dm.currency || '';
  const kind = dm.sub === 'services' ? 'services' : 'engineering';
  const ls = dm[kind];
  const money = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? '' : Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const cost = (l) => (l.qty !== null && l.qty !== undefined && l.qty !== '' && l.rate !== null && l.rate !== undefined && l.rate !== '' ? Number(l.qty) * Number(l.rate) : null);
  const total = (k) => dm[k].reduce((s, l) => s + (cost(l) || 0), 0);
  const label = { engineering: 'Daily mud engineer service', services: 'Daily services' };
  body.innerHTML = `${secHead('sc', `<span class="muted sec-sub">Today: ${esc(money(total('engineering') + total('services')))} ${esc(cur)}</span>`)}
    ${dm.carried ? '<div class="notice">The lines are carried from the previous report (services without the quantity): check them and save.</div>' : ''}
    <div class="seg" id="scSub">${['engineering', 'services'].map((k) => `<button data-ssub="${k}" class="${k === kind ? 'on' : ''}">${esc(label[k])} <span class="cnt">${dm[k].length}</span></button>`).join('')}</div>
    <div class="checks"><table class="edit compact" id="scT"><thead><tr><th>Description</th><th class="num">${kind === 'engineering' ? 'Days' : 'Qty'}</th><th class="num">Rate${cur ? ` (${esc(cur)})` : ''}</th><th class="num">Cost${cur ? ` (${esc(cur)})` : ''}</th>${ro ? '' : '<th></th>'}</tr></thead><tbody>
      ${ls.map((l, i) => `<tr>
        <td><input data-i="${i}" data-f="description" value="${esc(l.description || '')}" placeholder="${kind === 'engineering' ? 'e.g. Mud Supervisor-1' : 'e.g. Solids control package'}" ${ro ? 'readonly' : ''}></td>
        <td><input data-i="${i}" data-f="qty" type="number" step="any" min="0" value="${esc(l.qty ?? '')}" ${ro ? 'readonly' : ''}></td>
        <td><input data-i="${i}" data-f="rate" type="number" step="any" min="0" value="${esc(l.rate ?? '')}" ${ro ? 'readonly' : ''}></td>
        <td class="num calc" data-cost="${i}">${money(cost(l))}</td>
        ${ro ? '' : `<td><button class="btn sm danger" data-del="${i}" title="Remove">✕</button></td>`}</tr>`).join('')}
      ${ls.length ? '' : `<tr><td colspan="5" class="empty">No ${esc(label[kind].toLowerCase())} lines on this report.</td></tr>`}</tbody>
      <tfoot><tr><td colspan="3"><b>Total</b></td><td class="num" id="scTot">${money(total(kind))}</td>${ro ? '' : '<td></td>'}</tr></tfoot></table></div>
    ${ro ? '' : `<div class="toolbar" style="margin-top:8px"><button class="btn sm primary" id="scAdd" ${ls.length >= DMR_MAX[kind] ? 'disabled' : ''}>+ Add line</button><span class="muted">The DMR has ${DMR_MAX[kind]} rows.</span></div>`}
    <ul class="hint"><li>Cost = ${kind === 'engineering' ? 'days' : 'quantity'} × rate. The lines go into the charges of GENERATE DMR, with the quantity to date on its inventory page.</li></ul>`;
  $$('#scT input[data-i]', body).forEach((inp) => {
    inp.oninput = () => {
      const l = ls[Number(inp.dataset.i)];
      const f = inp.dataset.f;
      l[f] = f === 'description' ? inp.value : inp.value === '' ? null : Number(inp.value);
      const c = $(`[data-cost="${inp.dataset.i}"]`, body);
      if (c) c.textContent = money(cost(l));
      $('#scTot', body).textContent = money(total(kind));
      $('.sec-sub', body).textContent = `Today: ${money(total('engineering') + total('services'))} ${cur}`;
      cb.changed();
    };
  });
  $$('[data-del]', body).forEach((b) => { b.onclick = () => { ls.splice(Number(b.dataset.del), 1); cb.changed(); chargesTab(body, dm, cb); }; });
  if ($('#scAdd', body)) $('#scAdd', body).onclick = () => { ls.push({ description: '', qty: null, rate: null }); cb.changed(); chargesTab(body, dm, cb); };
  $$('[data-ssub]', body).forEach((b) => { b.onclick = () => { dm.sub = b.dataset.ssub; chargesTab(body, dm, cb); }; });
}
