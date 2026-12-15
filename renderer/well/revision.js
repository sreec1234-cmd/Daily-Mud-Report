'use strict';
/* global S1, can, $, $$, esc, blank, toast, call, go, state, wellHeader, pill, tag, dv, dn, cv, uh, opt, issuesList, fields, readFields, openImport, downloadTemplate, importHistoryHtml, bindImportHistory */
// Generic page for a revisioned, well-scoped dataset (drilling programme, mud programme, survey, formations).
// Changes normally go into a new draft revision that must be approved again. Where cfg.api.editApproved is given
// (drilling programme, mud programme), the approved revision can also be corrected in place with Edit: every change
// is written to the audit log, and the well setup must be validated again.
//
// cfg: { view, title, crumb, module, api: { list, get, current, create, save, approve, del }, cols, header, intro,
//        newRow(), viz(rev, el), below(rev, el) }
// cols: [{ k, label, q, type: text|number|select|textarea, options, ro, calc, w, fmt(row) }]

function gridCell(c, r) {
  if (c.ro || c.calc) return `<td class="${c.q || c.type === 'number' ? 'num' : ''} ${c.calc ? 'calcval' : ''}">${c.fmt ? c.fmt(r) : c.q ? dv(r[c.k], c.q, c.d) : esc(r[c.k] ?? '')}</td>`;
  const attrs = `data-k="${c.k}" ${c.q ? `data-q="${c.q}"` : ''} style="${c.w ? `min-width:${c.w}px` : ''}"`;
  if (c.type === 'select') return `<td><select ${attrs}>${opt(c.options, r[c.k], { blankLabel: '' })}</select></td>`;
  const val = c.q ? dn(r[c.k], c.q) : r[c.k] ?? '';
  return `<td class="${c.q || c.type === 'number' ? 'num' : ''}"><input ${attrs} ${c.q || c.type === 'number' ? 'type="number" step="any"' : ''} value="${esc(val)}"></td>`;
}

function readGridRow(tr, orig, cols) {
  const v = readFields(tr);
  const out = { ...orig, ...v };
  const changed = cols.some((c) => !c.ro && !c.calc && c.k in v && String(orig[c.k] ?? '') !== String(v[c.k] ?? '') && !(c.q && !blank(orig[c.k]) && !blank(v[c.k]) && Math.abs(Number(orig[c.k]) - Number(v[c.k])) < 1e-6 * Math.max(1, Math.abs(Number(orig[c.k])))));
  if (!orig.source) out.source = 'manual';
  else if (changed && orig.source !== 'manual') out.source = 'edited';
  if (!changed) for (const c of cols) if (c.q && c.k in v) out[c.k] = orig[c.k];
  // A cell left as it was shown keeps its stored value exactly (no rounding through the display unit).
  for (const el of $$('[data-k][data-q]', tr)) if (el.value !== '' && String(el.value) === String(dn(orig[el.dataset.k], el.dataset.q))) out[el.dataset.k] = orig[el.dataset.k];
  return out;
}

async function revisionPage(cfg, revId, opts = {}) {
  const h = await wellHeader(cfg.title, cfg.crumb, cfg.view);
  if (!h) return;
  const wellId = S1.wellId;
  const revs = await call(cfg.api.list, wellId);
  let rev = revId ? await call(cfg.api.get, revId) : await call(cfg.api.current, wellId);
  if (rev && rev.well_id !== wellId) rev = await call(cfg.api.current, wellId);
  const draft = rev && rev.status === 'Draft';
  const canEditApproved = !!(rev && rev.status === 'Approved' && can('edit') && cfg.api.editApproved);
  const editingApproved = canEditApproved && !!opts.edit;
  const editable = (draft && can('edit')) || editingApproved;
  const reload = (id, o) => { state.dirty = false; revisionPage(cfg, id || (rev && rev.id), o); };
  let work = rev ? rev.rows.map((r) => ({ ...r })) : [];

  const revOptions = revs.map((r) => [r.id, `Revision ${r.revision_no} · ${r.status} · ${r.rows} rows${r.file_name ? ` · ${r.file_name}` : ''}`]);
  const editedAfter = rev && rev.status === 'Approved' && rev.updated_at && rev.approved_at && String(rev.updated_at).slice(0, 19) > String(rev.approved_at).slice(0, 19);
  const who = rev ? (rev.status === 'Approved' ? `Approved by ${esc(rev.approved_by || '')} on ${esc(String(rev.approved_at || '').slice(0, 16))}${editedAfter ? ` · edited by ${esc(rev.updated_by || '')} on ${esc(String(rev.updated_at).slice(0, 16))}` : ''}` : rev.status === 'Draft' ? `Draft, last saved by ${esc(rev.updated_by || rev.created_by || '')} ${esc(String(rev.updated_at || rev.created_at || '').slice(0, 16))}` : `Superseded ${esc(String(rev.superseded_at || '').slice(0, 16))}`) : '';
  h.body.innerHTML = `
    ${cfg.intro ? `<div class="hint" style="margin:-4px 0 10px">${cfg.intro}</div>` : ''}
    <div class="toolbar">
      ${revs.length ? `<select id="revSel" style="max-width:420px">${opt(revOptions, rev && rev.id)}</select>` : '<span class="muted">No revisions yet.</span>'}
      ${rev ? `${pill(rev.status)} ${tag(rev.source)} <span class="muted">${who}</span>` : ''}
      <span class="spacer"></span>
      <button class="btn" id="tpl">Download template</button>
      ${canEditApproved && !editingApproved ? '<button class="btn primary" id="editApp">Edit</button>' : ''}
      ${editingApproved ? '<button class="btn" id="cancelEdit">Cancel editing</button>' : ''}
      ${can('edit') && !editingApproved ? `<button class="btn" id="imp">${(await importAcceptsPdf(cfg.module)) ? 'Import from Excel or PDF' : 'Import from Excel'}</button>` : ''}
      ${can('edit') && !editingApproved && !revs.some((r) => r.status === 'Draft') ? `<button class="btn" id="newRev">${rev ? 'New revision from this' : 'Enter manually'}</button>` : ''}
      ${draft && can('edit') && cfg.api.del ? '<button class="btn danger" id="delRev">Delete draft</button>' : ''}
      ${draft && can('approve') ? '<button class="btn primary" id="appRev">Approve revision</button>' : ''}
    </div>
    ${editingApproved ? `<div class="notice warn">Editing approved revision ${rev.revision_no}. Fill in or correct any cell, add or remove rows, then Save changes. The changes go straight into the approved revision and stay approved; each one is recorded in the audit log with its old and new value, and the well setup must be validated again.</div>`
    : canEditApproved ? `<div class="notice info">Revision ${rev.revision_no} is approved. Use <b>Edit</b> to correct it directly, or <b>New revision from this</b> to keep this revision as it is and approve the changes as a new revision.</div>`
      : rev && rev.status !== 'Draft' ? `<div class="notice info">Revision ${rev.revision_no} is ${rev.status.toLowerCase()} and read-only. To change it, create a new revision; the approved one stays as it is until the new one is approved.</div>` : ''}
    ${rev && rev.issues && rev.issues.length ? `<div class="panel"><h2>Checks</h2>${issuesList(rev.issues)}</div>` : ''}
    <div id="vizSlot"></div>
    ${rev ? `<div class="panel">
      ${cfg.header && cfg.header.length ? `<div class="formrow" id="revHead" style="margin-bottom:10px">${fields(cfg.header.map((f) => ({ ...f, ro: !editable })), rev)}</div>` : ''}
      <div class="toolbar" style="margin-bottom:8px"><h2 style="margin:0">${esc(cfg.rowsTitle || 'Rows')} (${work.length})</h2><span class="spacer"></span>
        ${editable ? `<span class="hint">Tip: paste cells copied from Excel into any box.</span><button class="btn" id="addRow">+ Add row</button><button class="btn primary" id="saveRev">${editingApproved ? 'Save changes' : 'Save draft'}</button>` : ''}</div>
      <div class="scroll" style="max-height:520px" id="gridWrap"></div></div>` : ''}
    <div id="belowSlot"></div>
    <div class="panel"><h2>Import history</h2><div id="histSlot"></div></div>`;

  const drawGrid = () => {
    const wrap = $('#gridWrap');
    if (!wrap) return;
    if (!work.length) { wrap.innerHTML = `<div class="empty">${editable ? 'No rows yet. Add rows, paste from Excel or import a file.' : 'No rows.'}</div>`; return; }
    wrap.innerHTML = `<table class="${editable ? 'edit' : 'data'} compact"><thead><tr><th>#</th>${cfg.cols.map((c) => `<th class="${c.q || c.type === 'number' ? 'num' : ''}">${uh(c.label, c.q)}${c.calc ? ' <span class="tag calculated">calc</span>' : ''}</th>`).join('')}<th>Source</th>${editable ? '<th></th>' : ''}</tr></thead>
      <tbody>${work.map((r, i) => `<tr data-i="${i}"><td class="muted">${i + 1}</td>${editable ? cfg.cols.map((c) => gridCell(c, r)).join('') : cfg.cols.map((c) => gridCell({ ...c, ro: true }, r)).join('')}<td>${tag(r.source || 'manual')}</td>
        ${editable ? `<td class="rowtools"><button class="x" data-up="${i}" title="Move up">↑</button><button class="x" data-dn="${i}" title="Move down">↓</button><button class="x" data-del="${i}" title="Delete row">×</button></td>` : ''}</tr>`).join('')}</tbody></table>`;
    if (!editable) return;
    const sync = () => { work = $$('#gridWrap tr[data-i]').map((tr) => readGridRow(tr, work[Number(tr.dataset.i)], cfg.cols)); };
    wrap.oninput = () => { state.dirty = true; };
    $$('[data-del]', wrap).forEach((b) => { b.onclick = () => { if (!askDelete('this row')) return; sync(); work.splice(Number(b.dataset.del), 1); state.dirty = true; drawGrid(); }; });
    $$('[data-up]', wrap).forEach((b) => { b.onclick = () => { sync(); const i = Number(b.dataset.up); if (i > 0) [work[i - 1], work[i]] = [work[i], work[i - 1]]; state.dirty = true; drawGrid(); }; });
    $$('[data-dn]', wrap).forEach((b) => { b.onclick = () => { sync(); const i = Number(b.dataset.dn); if (i < work.length - 1) [work[i + 1], work[i]] = [work[i], work[i + 1]]; state.dirty = true; drawGrid(); }; });
    // Paste a block copied from Excel: fills cells to the right and below, adding rows when needed.
    wrap.addEventListener('paste', (e) => {
      const el = e.target.closest('[data-k]');
      const text = (e.clipboardData || window.clipboardData).getData('text');
      if (!el || !/[\t\n]/.test(text.trim())) return;
      e.preventDefault();
      sync();
      const lines = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
      const editCols = cfg.cols.filter((c) => !c.ro && !c.calc);
      const startCol = editCols.findIndex((c) => c.k === el.dataset.k);
      const startRow = Number(el.closest('tr').dataset.i);
      lines.forEach((cells, ri) => {
        const idx = startRow + ri;
        if (!work[idx]) work[idx] = cfg.newRow ? cfg.newRow() : {};
        cells.forEach((v, ci) => {
          const c = editCols[startCol + ci];
          if (!c) return;
          const t = v.trim();
          work[idx][c.k] = c.q ? (t === '' ? null : cv(t.replace(/,/g, ''), c.q)) : c.type === 'number' ? (t === '' ? null : Number(t.replace(/,/g, ''))) : t;
          work[idx].source = work[idx].source && work[idx].source !== 'manual' ? 'edited' : 'manual';
        });
      });
      state.dirty = true;
      drawGrid();
      toast(`Pasted ${lines.length} rows`);
    });
    work.sync = sync;
  };
  drawGrid();

  const histSlot = $('#histSlot');
  const loadHist = async () => { histSlot.innerHTML = await importHistoryHtml(cfg.module, wellId); bindImportHistory(histSlot, cfg.module, () => reload()); };
  loadHist();
  if (cfg.viz && rev) cfg.viz(rev, $('#vizSlot'));
  if (cfg.below) cfg.below(rev, $('#belowSlot'));

  if ($('#revSel')) $('#revSel').onchange = (e) => { if (!state.dirty || confirm('Discard unsaved changes?')) reload(Number(e.target.value)); };
  if ($('#editApp')) $('#editApp').onclick = () => reload(rev.id, { edit: true });
  if ($('#cancelEdit')) $('#cancelEdit').onclick = () => { if (!state.dirty || confirm('Discard unsaved changes?')) reload(rev.id); };
  $('#tpl').onclick = () => downloadTemplate(cfg.module, wellId);
  if ($('#imp')) $('#imp').onclick = () => openImport(cfg.module, { wellId, title: `Import ${cfg.title}`, onDone: () => reload(null) });
  if ($('#newRev')) $('#newRev').onclick = async () => { const id = await call(cfg.api.create, wellId, { fromId: rev ? rev.id : null }); toast('New draft revision created'); reload(id); };
  if ($('#delRev')) $('#delRev').onclick = async () => { if (!confirm(`Delete draft revision ${rev.revision_no}?`)) return; await call(cfg.api.del, rev.id); toast('Draft deleted'); reload(null); };
  if ($('#appRev')) {
    $('#appRev').onclick = async () => {
      if (state.dirty) { toast('Save the draft before approving it.', true); return; }
      if (!confirm(`Approve revision ${rev.revision_no}? ${revs.some((r) => r.status === 'Approved') ? 'The currently approved revision will be superseded.' : ''}`)) return;
      await call(cfg.api.approve, rev.id); toast(`Revision ${rev.revision_no} approved`); reload(rev.id);
    };
  }
  if ($('#addRow')) $('#addRow').onclick = () => { if (work.sync) work.sync(); work.push(cfg.newRow ? cfg.newRow(work) : {}); state.dirty = true; drawGrid(); const last = $$('#gridWrap tr[data-i]').pop(); if (last) { const f = $('input,select', last); if (f) f.focus(); } };
  if ($('#saveRev')) {
    $('#saveRev').onclick = async () => {
      if (work.sync) work.sync();
      const header = $('#revHead') ? readFields($('#revHead')) : {};
      if (editingApproved) {
        // Rows keep their ids, so reports that point at a row keep pointing at it.
        const res = await call(cfg.api.editApproved, rev.id, work.map(({ sort, ...r }) => r), header);
        toast(res && res.changes ? `Revision ${rev.revision_no} updated (${res.changes} change${res.changes === 1 ? '' : 's'}). Validate the well setup again.` : 'No changes to save.');
        reload(rev.id);
        return;
      }
      const rows = work.map(({ id, sort, ...r }) => r);
      await call(cfg.api.save, rev.id, rows, header);
      toast('Draft saved');
      reload(rev.id);
    };
  }
  return rev;
}
