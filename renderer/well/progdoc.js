'use strict';
/* global S1, $, $$, esc, toast, call, go, openModal, setWell, openImport, Units, loadUnits, can */
// Read a programme document (PDDP, drilling programme) once and take everything the program can from it:
// well details, hole sections, formation tops, mud programme, BHA, and every chapter as reference.
// Nothing is saved until "Import selected"; each part is imported as a draft revision with its own history.

const PD_WELL_LABEL = { planned_td_m: 'Planned total depth' };

function openProgrammeDoc(wellId, { onDone = () => {} } = {}) {
  let r = null; // programmeDocRead result
  const pick = {}; // module → true / false
  const wellPick = {}; // key → true / false
  const wellVal = {}; // key → value (edited)
  const done = {}; // module → import result (imported from "Check and correct")
  const m = openModal({ title: 'Read a programme document', size: 'large', body: '<div id="pdw"></div>' });
  m.el.style.width = 'min(1180px, 100%)';
  const w = $('#pdw', m.body);
  const foot = (html) => { m.foot.innerHTML = html; };

  function choose() {
    w.innerHTML = `<div class="hint" style="margin-bottom:10px">Choose the drilling programme as issued (PDDP, two-phase programme, well proposal): a PDF with text, or the Excel workbook. Everything is read at once and shown for checking. Nothing is saved until you press <b>Import selected</b>.</div>
      <div class="dropzone" id="pdz"><div style="font-size:28px">⇪</div><b>Drop the programme PDF here</b> or click to choose it<div class="hint">.pdf, .xlsx or .csv. A scanned PDF (a picture of the pages) has no text to read.</div></div>
      <input type="file" id="pdf" accept=".pdf,.xlsx,.xlsm,.csv,application/pdf" class="hidden">
      <div class="panel" style="margin-top:12px"><h2>What is read</h2><ul style="margin:4px 0 0 18px;padding:0;font-size:12.5px;line-height:1.6">
        <li><b>Well details</b>: well name, rig, field, client, location or surface coordinates, well type, planned TD, spud date, AFE / contract reference.</li>
        <li><b>Hole sections</b> from the casing programme or hole size table: sizes, depths, casing, mud system and weight per section (existing strings of a sidetrack are marked).</li>
        <li><b>Formation tops</b> with MD, TVD, mud type and mud weight.</li>
        <li><b>Mud programme</b> intervals and properties; when the document has no mud programme, the mud system and weight window of each section.</li>
        <li><b>BHA</b> tallies when the document has them.</li>
        <li><b>Everything else</b> (objectives, directional and survey data, logs, completion, offset wells, hazards, attachments) kept with the well chapter by chapter, to look up later.</li></ul></div>`;
    foot('<span class="spacer"></span><button class="btn" data-x>Cancel</button>');
    $('[data-x]', m.foot).onclick = m.close;
    const dz = $('#pdz', w); const fi = $('#pdf', w);
    dz.onclick = () => fi.click();
    dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('over'); };
    dz.ondragleave = () => dz.classList.remove('over');
    dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove('over'); if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]); };
    fi.onchange = () => { if (fi.files[0]) load(fi.files[0]); };
  }

  async function load(file) {
    $('#pdz', w).innerHTML = `<b>Reading ${esc(file.name)}…</b><div class="hint">Finding the well details, tables and chapters</div>`;
    try {
      r = await call('programmeDocRead', wellId || null, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    } catch (err) { choose(); return; }
    for (const p of r.parts) pick[p.module] = !!(p.found && p.summary && p.summary.valid);
    for (const f of r.well) { wellPick[f.key] = f.apply && !f.same; wellVal[f.key] = f.value; }
    review();
  }

  const fmtWell = (f, v) => {
    if (v === null || v === undefined || v === '') return '<span class="muted">—</span>';
    if (f.key === 'planned_td_m') return esc(`${Units.format(Number(v), 'depth', (S1.units && S1.units.depth) || 'ft', 0)} ${Units.label((S1.units && S1.units.depth) || 'ft')}`);
    return esc(v);
  };

  function partHtml(p) {
    if (!p.found) return `<div class="pdpart off"><div class="pdhead"><input type="checkbox" disabled style="width:auto"><b>${esc(p.title)}</b><span class="muted">Not found in this document</span></div></div>`;
    const s = p.summary || { total: 0, valid: 0, rejected: 0, warnings: 0 };
    const isDone = done[p.module];
    const cols = p.columns.filter((c) => p.rows.some((x) => x.raw[c.key] !== null && x.raw[c.key] !== undefined && x.raw[c.key] !== ''));
    const prob = p.rows.filter((x) => x.errors.length || x.warnings.length).length;
    return `<div class="pdpart ${isDone ? 'done' : ''}" data-part="${p.module}">
      <div class="pdhead"><input type="checkbox" data-pick="${p.module}" style="width:auto" ${pick[p.module] && !isDone ? 'checked' : ''} ${isDone || !s.valid ? 'disabled' : ''}>
        <b>${esc(p.title)}</b>
        <span class="pill ${s.rejected ? 's-in-progress' : 's-completed'}">${s.valid} of ${s.total} ready</span>
        ${prob ? `<span class="muted">${prob} with notes</span>` : ''}
        <span class="spacer"></span>
        ${isDone ? `<span class="pill s-approved">Imported: ${isDone.summary.imported + isDone.summary.updated} records</span>` : r.wellId ? `<button class="btn sm" data-check="${p.module}">Check and correct…</button>` : ''}</div>
      <ul class="pdnotes">${p.notes.map((n) => `<li>${esc(n)}</li>`).join('')}${(p.general || []).map((g) => `<li class="wrns">${esc(g.message)}</li>`).join('')}</ul>
      <div class="scroll" style="max-height:230px"><table class="compact data"><thead><tr><th>Row</th>${cols.map((c) => `<th>${esc(c.label)}${c.unit ? ` <span class="u">(${esc(Units.label(c.unit))})</span>` : ''}</th>`).join('')}<th>Notes</th></tr></thead>
        <tbody>${p.rows.map((x) => `<tr class="${x.errors.length ? 'err' : x.warnings.length ? 'wrn' : ''}"><td class="muted">${x.row}</td>${cols.map((c) => { const t = String(x.raw[c.key] ?? ''); return `<td class="wrap" ${t.length > 140 ? `title="${esc(t)}"` : ''}>${esc(t.length > 140 ? `${t.slice(0, 137)}…` : t)}</td>`; }).join('')}
          <td class="wrap">${x.errors.map((e) => `<div class="errs">✕ ${esc(e.message)}</div>`).join('')}${x.warnings.map((e) => `<div class="wrns">! ${esc(e.message)}</div>`).join('')}</td></tr>`).join('')}</tbody></table></div></div>`;
  }

  function review() {
    const found = r.parts.filter((p) => p.found);
    const infoCount = r.chapters.reduce((n, c) => n + c.pairs.filter((x) => x.value).length, 0);
    w.innerHTML = `
      <div class="notice ok"><b>${esc(r.file)}</b> · ${r.pages} ${r.kind === 'pdf' ? 'pages' : 'sheets'} · depths in ${esc(r.depthUnit)}.
        Found ${r.well.length} well details, ${found.map((p) => `${p.summary ? p.summary.total : 0} ${p.module === 'pddp' ? 'hole sections' : p.module === 'formations' ? 'formation tops' : p.module === 'mudprog' ? 'mud programme intervals' : 'BHA rows'}`).join(', ') || 'no tables'}, and ${r.chapters.length} chapters (${infoCount} labelled values).
        <div class="hint" style="margin-top:4px">Untick anything you do not want. Programmes and formations are saved as new <b>draft</b> revisions: you can still edit them, and they need approval as usual.${r.wellId ? '' : ' A new well is created from the well details.'}</div></div>

      <div class="pdpart"><div class="pdhead"><b>Well details</b><span class="muted">${r.wellId ? 'Ticked values replace the well\'s; a value already in the well is left as it is unless you tick it.' : 'The new well gets the ticked values. The well name is needed.'}</span></div>
        ${r.well.length ? `<table class="compact data"><thead><tr><th style="width:28px"></th><th>Field</th><th>From the document</th>${r.wellId ? '<th>In the well now</th>' : ''}<th>Read from</th></tr></thead><tbody>
          ${r.well.map((f) => `<tr><td><input type="checkbox" data-wk="${f.key}" style="width:auto" ${wellPick[f.key] ? 'checked' : ''}></td><td>${esc(PD_WELL_LABEL[f.key] || f.label)}</td>
            <td>${f.key === 'planned_td_m' ? fmtWell(f, wellVal[f.key]) : `<input data-wv="${f.key}" value="${esc(wellVal[f.key])}" style="min-width:220px">`}${f.note ? `<div class="hint">${esc(f.note)}</div>` : ''}</td>
            ${r.wellId ? `<td>${f.same ? '<span class="pill s-completed">same</span>' : fmtWell(f, f.current)}</td>` : ''}<td class="muted wrap">${esc(f.source)}</td></tr>`).join('')}</tbody></table>`
        : '<div class="muted">No well details (label and value pairs such as "Well Name | …") were recognised.</div>'}</div>

      ${r.parts.map(partHtml).join('')}

      <div class="pdpart"><div class="pdhead"><input type="checkbox" id="keepInfo" style="width:auto" checked><b>Programme information kept with the well</b><span class="muted">${r.chapters.length} chapters, shown on the well configuration page</span></div>
        <div class="pdchapters">${r.chapters.map((c) => `<details><summary><b>${esc(c.no ? `${c.no}. ` : '')}${esc(c.title)}</b> <span class="muted">${c.pairs.filter((x) => x.value).length} values · ${esc(c.pages.join(', '))}</span></summary>
          ${c.pairs.filter((x) => x.value).length ? `<table class="compact data"><tbody>${c.pairs.filter((x) => x.value).map((x) => `<tr><td style="width:40%">${esc(x.sub ? `${x.sub} · ` : '')}${esc(x.label)}</td><td class="wrap">${esc(x.value)}</td></tr>`).join('')}</tbody></table>` : '<div class="muted" style="padding:4px 0">No labelled values; the chapter text is kept.</div>'}</details>`).join('')}</div></div>
      <div class="hint">Not read: drawings and pictures inside the PDF (schematics, plots), scanned pages, and files the document only names as attachments. Tables the program has no place for (logs, offset wells, completion) are kept as text in the programme information.</div>`;
    $$('[data-pick]', w).forEach((el) => { el.onchange = () => { pick[el.dataset.pick] = el.checked; }; });
    $$('[data-wk]', w).forEach((el) => { el.onchange = () => { wellPick[el.dataset.wk] = el.checked; }; });
    $$('[data-wv]', w).forEach((el) => { el.oninput = () => { wellVal[el.dataset.wv] = el.value.trim(); const c = $(`[data-wk="${el.dataset.wv}"]`, w); if (c && !c.checked) { c.checked = true; wellPick[el.dataset.wv] = true; } }; });
    $$('[data-check]', w).forEach((b) => {
      b.onclick = () => {
        const p = r.parts.find((x) => x.module === b.dataset.check);
        openImport(p.module, {
          wellId: r.wellId, title: `Check and import: ${p.title}`,
          preloaded: { ...p, ...p.setup, title: p.title2, mapping: p.setup.mapping, units: p.setup.units },
          onDone: (res) => { done[p.module] = res; pick[p.module] = false; review(); },
        });
      };
    });
    foot('<button class="btn" id="pdBack">Choose another file</button><span class="spacer"></span><button class="btn" data-x>Cancel</button><button class="btn primary" id="pdGo">Import selected</button>');
    $('[data-x]', m.foot).onclick = m.close;
    $('#pdBack', m.foot).onclick = choose;
    $('#pdGo', m.foot).onclick = run;
  }

  async function run(e) {
    const btn = e.target;
    const well = Object.fromEntries(Object.keys(wellPick).filter((k) => wellPick[k] && wellVal[k] !== '' && wellVal[k] !== null).map((k) => [k, wellVal[k]]));
    const parts = r.parts.filter((p) => p.found && pick[p.module] && !done[p.module]);
    const keepInfo = $('#keepInfo', w).checked;
    if (!r.wellId && !well.name) { toast('Tick the well name (or type one) to create the well.', true); return; }
    if (!Object.keys(well).length && !parts.length && !keepInfo) { toast('Nothing is selected.', true); return; }
    btn.disabled = true;
    const results = [];
    let wid = r.wellId;
    try {
      const a = await call('programmeDocApply', r.token, { well, keepInfo });
      wid = a.wellId;
      if (Object.keys(well).length) results.push(`${r.wellId ? 'Well details updated' : 'Well created'} (${Object.keys(well).length} fields)`);
      if (keepInfo) results.push(`Programme information kept (${r.chapters.length} chapters)`);
    } catch (err) { btn.disabled = false; return; }
    for (const p of parts) {
      try {
        const res = await call('importCommit', p.token, { ...p.setup, mode: 'valid' });
        done[p.module] = res;
        results.push(`${p.title}: ${res.summary.imported + res.summary.updated} records${res.summary.rejected ? `, ${res.summary.rejected} rejected` : ''}`);
      } catch (err) { results.push(`${p.title}: not imported (${err.message})`); }
    }
    for (const p of r.parts) if (done[p.module] && !parts.includes(p)) results.push(`${p.title}: imported from Check and correct`);
    if (!r.wellId && wid) setWell(wid);
    w.innerHTML = `<div class="notice ok"><b>Programme document imported.</b> The original file is kept with the import history.</div>
      <ul style="margin:8px 0 0 18px;padding:0;line-height:1.7">${results.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <div class="hint" style="margin-top:8px">Open each step of the well configuration to check the draft revisions and approve them.</div>`;
    foot('<span class="spacer"></span><button class="btn primary" id="pdFin">Go to well configuration</button>');
    $('#pdFin', m.foot).onclick = () => { m.close(); onDone(wid); go('s1-config'); };
    toast('Programme document imported');
  }

  choose();
  return m;
}

// Programme documents kept with a well: list on the configuration page, and the chapters in a viewer.
async function programmeDocsPanel(el, wellId) {
  const docs = await call('listProgrammeDocs', wellId);
  el.innerHTML = `<div class="toolbar" style="margin-bottom:6px"><h2 style="margin:0">Programme documents</h2><span class="spacer"></span>
      ${can('edit') ? '<button class="btn" id="pdRead">Read a programme PDF…</button>' : ''}</div>
    ${docs.length ? `<table class="compact data"><thead><tr><th>File</th><th>Read</th><th>By</th><th></th></tr></thead><tbody>${docs.map((d) => `<tr><td>${esc(d.file_name)}</td><td>${esc(String(d.created_at).slice(0, 16))}</td><td>${esc(d.created_by || '')}</td>
      <td class="rowtools"><button class="btn sm" data-pdv="${d.id}">View information</button>${can('edit') ? ` <button class="btn sm" data-pdd="${d.id}">Delete</button>` : ''}</td></tr>`).join('')}</tbody></table>`
    : '<div class="muted">No programme document read yet. Read the PDDP once to fill the well details, hole sections, formation tops and mud programme, and keep the rest of it here.</div>'}`;
  if ($('#pdRead', el)) $('#pdRead', el).onclick = () => openProgrammeDoc(wellId);
  $$('[data-pdv]', el).forEach((b) => { b.onclick = () => viewProgrammeDoc(Number(b.dataset.pdv)); });
  $$('[data-pdd]', el).forEach((b) => {
    b.onclick = async () => {
      if (!window.confirm('Delete this programme information? The well details, programmes and formations it brought in stay.')) return;
      await call('deleteProgrammeDoc', Number(b.dataset.pdd));
      toast('Programme information deleted');
      programmeDocsPanel(el, wellId);
    };
  });
}

async function viewProgrammeDoc(id) {
  const d = await call('getProgrammeDoc', id);
  const chs = d.data.chapters || [];
  const m = openModal({
    title: d.file_name, size: 'large',
    body: `<div class="toolbar"><input id="pdq" placeholder="Search the document" style="max-width:320px"><span class="spacer"></span><span class="muted">Read ${esc(String(d.created_at).slice(0, 16))} by ${esc(d.created_by || '')}</span></div>
      <div id="pdcl"></div>`,
  });
  m.el.style.width = 'min(1100px, 100%)';
  const draw = (q) => {
    const re = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
    const list = chs.filter((c) => !re || re.test(c.title) || re.test(c.text) || c.pairs.some((p) => re.test(p.label) || re.test(p.value)));
    $('#pdcl', m.body).innerHTML = list.map((c) => `<details ${re || list.length <= 3 ? 'open' : ''} class="pdchap"><summary><b>${esc(c.no ? `${c.no}. ` : '')}${esc(c.title)}</b> <span class="muted">${esc((c.pages || []).join(', '))}</span></summary>
      ${c.pairs.filter((p) => p.value).length ? `<table class="compact data" style="margin:6px 0"><tbody>${c.pairs.filter((p) => p.value).map((p) => `<tr><td style="width:38%">${esc(p.sub ? `${p.sub} · ` : '')}${esc(p.label)}</td><td class="wrap">${esc(p.value)}</td></tr>`).join('')}</tbody></table>` : ''}
      <pre class="pdtext">${esc(c.text)}</pre></details>`).join('') || '<div class="empty">Nothing matches.</div>';
  };
  draw('');
  let t;
  $('#pdq', m.body).oninput = (e) => { clearTimeout(t); t = setTimeout(() => draw(e.target.value.trim()), 200); };
}

window.openProgrammeDoc = openProgrammeDoc;
window.programmeDocsPanel = programmeDocsPanel;
