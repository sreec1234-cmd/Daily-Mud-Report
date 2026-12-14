'use strict';
/* global $, $$, esc, call, toast, can, dv, ul */
// Transaction history with undo (14.0 Fluid inventory and 15.0 Product concentration): the saved lines of 13.0 and
// 14.0 over the reports of the well (src/stage2/txhistory.js). Undo takes a line out of its report and saves that
// report again; the undone line is listed below with who undid it and why, and Restore puts it back.

const TXH = { product: { kind: 'product', scope: 'report', q: '' }, fluid: { kind: 'fluid', scope: 'report', q: '' } };

// el: container. opts: { key ('product' | 'fluid': remembers the filters), wellId, reportId (the report on screen),
// canChange(reportId) → message or null (e.g. unsaved lines on screen), afterChange(result) }.
async function txHistoryPanel(el, opts) {
  const f = TXH[opts.key];
  const ro = !can('edit');
  // Filters and the reason are not report data: they do not mark the report as changed.
  if (!el._thBound) { el._thBound = true; ['input', 'change'].forEach((ev) => el.addEventListener(ev, (e) => e.stopPropagation())); }
  el.innerHTML = '<div class="empty">Loading the transaction history…</div>';
  let h;
  try { h = await call('transactionHistory', opts.wellId, { kind: f.kind, reportId: f.scope === 'report' ? opts.reportId : null }); } catch (err) { el.innerHTML = `<div class="notice">${esc(err.message)}</div>`; return; }
  const qty = (r) => (r.qty === null ? '' : r.kind === 'fluid' ? `${dv(r.qty, 'volume', 2)} ${ul('volume')}` : `${+r.qty.toFixed(3)} ${r.unit || ''}`);
  const src = (r) => (r.kind === 'fluid' ? '14.0' : '13.0');
  const match = (r) => !f.q || [r.type_label, r.sub_type, r.item, r.from, r.to, r.reference, r.remarks, `#${r.report_no}`].join(' ').toLowerCase().includes(f.q.toLowerCase());
  const rows = h.rows.filter(match);
  const undone = h.undone.filter(match);
  const cells = (r) => `<td>${r.report_no ? `#${esc(r.report_no)}` : ''}</td><td>${esc(r.report_date || '')}</td><td class="small">${r.entered_at ? esc(r.entered_at) : '<span class="muted">–</span>'}${r.entered_by ? `<div class="muted">${esc(r.entered_by)}</div>` : ''}</td><td>${esc(src(r))} · ${esc(r.seq)}</td><td>${esc(r.type_label)}</td><td>${esc(r.sub_type || '')}</td><td>${esc(r.item || '')}</td>
    <td>${esc(r.from || '')}</td><td>${esc(r.to || '')}</td><td class="num">${esc(qty(r))}</td><td>${esc(r.reference || '')}</td><td>${esc(r.remarks || '')}</td>`;
  el.innerHTML = `<div class="toolbar" style="gap:10px;align-items:flex-end;flex-wrap:wrap">
      <div class="field"><label>Transactions</label><select data-th="kind"><option value="product">Product inventory (13.0)</option><option value="fluid">Fluid inventory (14.0)</option><option value="all">Both</option></select></div>
      <div class="field"><label>Reports</label><select data-th="scope"><option value="report">This report</option><option value="well">All reports of the well</option></select></div>
      <div class="field"><label>Search</label><input data-th="q" value="${esc(f.q)}" placeholder="product, pit, reference…"></div>
      <span class="muted small">${rows.length} saved line${rows.length === 1 ? '' : 's'}${undone.length ? ` · ${undone.length} undone` : ''}</span></div>
    <div class="checks"><table class="data compact inv-stock" data-thlist><thead><tr><th>Report</th><th>Date</th><th>Entered</th><th>Line</th><th>Transaction</th><th>Kind</th><th>Product / fluid</th><th>From</th><th>To / pit</th><th class="num">Quantity</th><th>Reference</th><th>Remarks</th><th></th></tr></thead>
      <tbody>${rows.map((r) => `<tr data-throw="${esc(r.kind)}:${r.id}">${cells(r)}<td>${ro ? '' : `<button class="btn sm" data-undo="${esc(r.kind)}:${r.id}" type="button" title="Take this line out of its report">Undo</button>`}</td></tr>`).join('')
        || `<tr><td colspan="13" class="empty">No saved ${f.kind === 'all' ? '' : f.kind === 'fluid' ? 'fluid ' : 'product '}transactions${f.scope === 'report' ? ' on this report' : ''}.${f.scope === 'report' ? ' Lines typed on screen appear here once the report is saved.' : ''}</td></tr>`}</tbody></table></div>
    <h3>Undone transactions</h3>
    <div class="checks"><table class="data compact inv-stock" data-thundone><thead><tr><th>Report</th><th>Date</th><th>Entered</th><th>Line</th><th>Transaction</th><th>Kind</th><th>Product / fluid</th><th>From</th><th>To / pit</th><th class="num">Quantity</th><th>Reference</th><th>Remarks</th><th>Undone</th><th></th></tr></thead>
      <tbody>${undone.map((r) => `<tr class="muted">${cells(r)}<td>${esc(r.undone_at || '')} · ${esc(r.undone_by || '')}${r.reason ? `<div class="small">${esc(r.reason)}</div>` : ''}</td><td>${ro ? '' : `<button class="btn sm" data-restore="${r.log_id}" type="button" title="Put this line back on its report">Restore</button>`}</td></tr>`).join('')
        || '<tr><td colspan="14" class="empty">Nothing undone.</td></tr>'}</tbody></table></div>
    <ul class="hint" style="line-height:1.6">
      <li>Undo takes the line out of its report and saves that report again: the stock, pit volumes, daily cost and concentrations of that report and the reports after it are worked out again without it. The line is kept here with who undid it, when and why; Restore puts it back at the same place in its report.</li>
      <li>Only saved lines are listed. Save the report before undoing a line of the report on screen.</li>
    </ul>`;
  $('[data-th="kind"]', el).value = f.kind;
  $('[data-th="scope"]', el).value = f.scope;
  const redraw = () => txHistoryPanel(el, opts);
  $('[data-th="kind"]', el).onchange = (e) => { f.kind = e.target.value; redraw(); };
  $('[data-th="scope"]', el).onchange = (e) => { f.scope = e.target.value; redraw(); };
  let qt;
  $('[data-th="q"]', el).oninput = (e) => { clearTimeout(qt); qt = setTimeout(() => { f.q = e.target.value; redraw().then(() => { const i = $('[data-th="q"]', el); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }); }, 300); };
  const blocked = (reportId) => { const m = opts.canChange ? opts.canChange(reportId) : null; if (m) toast(m, true); return !!m; };
  const done = async (res, what) => {
    const n = res.errors.length;
    toast(`${what} on report #${res.report_no}${n ? ` · ${n} problem${n === 1 ? '' : 's'} to check on that report` : ''}`, n > 0);
    if (opts.afterChange) await opts.afterChange(res);
    else redraw();
  };
  // Undo asks for a reason on the line itself (no pop-up), then confirms.
  $$('[data-undo]', el).forEach((b) => { b.onclick = () => {
    const [kind, id] = b.dataset.undo.split(':');
    const r = h.rows.find((x) => x.kind === kind && x.id === Number(id));
    if (!r || blocked(r.report_id)) return;
    const td = b.parentElement;
    td.innerHTML = `<div class="toolbar" style="gap:4px;flex-wrap:nowrap"><input data-ureason placeholder="Reason (optional)" style="min-width:150px"><button class="btn sm danger" data-uok type="button">Confirm undo</button><button class="btn sm" data-uno type="button">Cancel</button></div>`;
    $('[data-ureason]', td).focus();
    $('[data-uno]', td).onclick = redraw;
    $('[data-uok]', td).onclick = async () => {
      try { const res = await call('undoTransaction', kind, Number(id), { reason: $('[data-ureason]', td).value || null }); await done(res, `${r.type_label} undone`); } catch (err) { toast(err.message, true); redraw(); }
    };
  }; });
  $$('[data-restore]', el).forEach((b) => { b.onclick = async () => {
    const r = h.undone.find((x) => x.log_id === Number(b.dataset.restore));
    if (!r || blocked(r.report_id)) return;
    try { const res = await call('restoreTransaction', r.log_id); await done(res, `${r.type_label} restored`); } catch (err) { toast(err.message, true); redraw(); }
  }; });
}
