'use strict';
/* global $, $$, can, esc, toast, call, openModal, opt, downloadBytes, Units, S1 */
// Reusable import wizard: 1 file (Excel, CSV or, for programme documents, PDF) → 2 sheet and column mapping
// → 3 preview and corrections → 4 result.

const IMPORT_OPTIONS = {
  inventory: [['updateExisting', 'Update products that already exist (matched by product code)', true], ['linkToWell', 'Also assign the imported products to the selected well', true]],
  obm: [['linkToWell', 'Also add every imported formulation to this well (normally you select them after the upload)', false]],
  bha: [['dp_to_surface', 'The drill pipe at the top reaches surface: its length follows the bit depth on each report', true]],
};

// Which modules read PDF documents (from the import specifications, asked once).
let IMPORT_SPECS = null;
async function importAcceptsPdf(module) {
  if (!IMPORT_SPECS) {
    try { IMPORT_SPECS = Object.fromEntries((await call('importSpecsList')).map((x) => [x.module, x])); } catch (err) { IMPORT_SPECS = {}; }
  }
  return !!(IMPORT_SPECS[module] && IMPORT_SPECS[module].pdf);
}
const importAcceptsImage = (module) => !!(IMPORT_SPECS && IMPORT_SPECS[module] && IMPORT_SPECS[module].image);

async function downloadTemplate(module, wellId) {
  const bytes = await call('importTemplate', module, wellId || null);
  downloadBytes(bytes, `${module}-template.xlsx`);
}

function openImport(module, { wellId = null, title = 'Import from Excel', onDone = () => {}, options: extraOptions = {}, preloaded = null } = {}) {
  let session = null; // from importStart
  let setup = null; // sheet, headerRow, headers, mapping, units, top
  let edits = {};
  let preview = null;
  let onlyProblems = true;
  const options = { ...Object.fromEntries((IMPORT_OPTIONS[module] || []).map(([k, , d]) => [k, d])), ...extraOptions };

  const m = openModal({ title, body: '<div id="wiz"></div>', buttons: [] });
  const wiz = $('#wiz', m.body);
  const steps = (n) => `<div class="steps">${['Choose file', 'Map columns', 'Check and correct', 'Done'].map((s, i) => `<span class="${i + 1 === n ? 'on' : i + 1 < n ? 'done' : ''}">${i + 1}. ${s}</span>`).join('')}</div>`;
  const footer = (html) => { m.foot.innerHTML = html; };
  const optsHtml = () => (IMPORT_OPTIONS[module] || []).map(([k, label]) => `<label style="display:flex;gap:6px;align-items:center;font-size:12.5px;color:var(--ink)"><input type="checkbox" style="width:auto" data-opt="${k}" ${options[k] ? 'checked' : ''}> ${esc(label)}</label>`).join('');
  const bindOpts = () => $$('[data-opt]', m.body).forEach((el) => { el.onchange = () => { options[el.dataset.opt] = el.checked; }; });

  // ---------- step 1 ----------
  const EXCEL_ACCEPT = '.xlsx,.xlsm,.csv,.xls';
  async function step1() {
    const pdf = await importAcceptsPdf(module);
    const img = importAcceptsImage(module);
    const anyAccept = `${EXCEL_ACCEPT}${pdf ? ',.pdf' : ''}${img ? ',.jpg,.jpeg,.png' : ''}`;
    wiz.innerHTML = `${steps(1)}<div style="height:12px"></div>
      ${pdf ? `<div class="srcpick">
        <button class="srccard" id="pickXl"><span class="ico">▦</span><b>Excel file</b><span class="hint">.xlsx or .csv: the template, or the original programme workbook</span></button>
        <button class="srccard" id="pickPdf"><span class="ico">▤</span><b>PDF document</b><span class="hint">${img ? 'A BHA report or work string report saved as PDF (with text, not a scan)' : 'The PDDP or mud programme as issued (a PDF with text, not a scan)'}</span></button>
        ${img ? '<button class="srccard" id="pickImg"><span class="ico">▣</span><b>Picture</b><span class="hint">.jpg or .png: a screenshot or photo of the BHA table with its grid lines, read by OCR</span></button>' : ''}
      </div>` : ''}
      <div class="dropzone" id="dz"><div style="font-size:28px">⇪</div><b>Drop ${img ? 'an Excel, PDF or picture file' : pdf ? 'an Excel or PDF file' : 'an Excel file'} here</b> or click to choose one<div class="hint">${img ? '.xlsx, .csv, .pdf, .jpg or .png. ' : pdf ? '.xlsx, .csv or .pdf. ' : '.xlsx or .csv. '}Old .xls files: open in Excel and save as .xlsx first.</div></div>
      <input type="file" id="fileIn" accept="${anyAccept}" class="hidden">
      ${img ? '<div class="hint" style="margin-top:8px">BHA tallies are read in their own layout: service company BHA reports, rig BHA worksheets (one BHA per sheet), joint-by-joint tallies and work string PDFs. Each BHA found is offered as a sheet, with pipe joints grouped by size and the length per joint.</div>' : pdf ? '<div class="hint" style="margin-top:8px">From a programme document the hole sections, casing points, mud weights and formation tops are found in its tables and shown for checking before anything is saved.</div>' : ''}
      <div style="margin-top:12px;display:flex;gap:10px;align-items:center"><button class="btn" id="tpl">Download Excel template</button><span class="hint">The template lists every column, which are mandatory, and the units accepted.</span></div>
      ${optsHtml() ? `<div class="panel" style="margin-top:12px"><h2>Options</h2>${optsHtml()}</div>` : ''}`;
    footer('<button class="btn" data-close2>Cancel</button>');
    $('[data-close2]', m.foot).onclick = m.close;
    bindOpts();
    const dz = $('#dz', wiz); const fi = $('#fileIn', wiz);
    const pick = (accept) => { fi.accept = accept; fi.click(); };
    dz.onclick = () => pick(anyAccept);
    if (pdf) { $('#pickXl', wiz).onclick = () => pick(EXCEL_ACCEPT); $('#pickPdf', wiz).onclick = () => pick('.pdf,application/pdf'); }
    if (img) $('#pickImg', wiz).onclick = () => pick('.jpg,.jpeg,.png,image/jpeg,image/png');
    dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('over'); };
    dz.ondragleave = () => dz.classList.remove('over');
    dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove('over'); if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]); };
    fi.onchange = () => { if (fi.files[0]) load(fi.files[0]); };
    $('#tpl', wiz).onclick = () => downloadTemplate(module, wellId);
  }
  async function load(file) {
    wiz.querySelector('#dz').innerHTML = `<b>Reading ${esc(file.name)}…</b>${/\.pdf$/i.test(file.name) ? '<div class="hint">Finding the tables in the document</div>' : /\.(jpe?g|png)$/i.test(file.name) ? '<div class="hint">Reading the picture (OCR): this takes a few seconds</div>' : ''}`;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      session = await call('importStart', module, wellId, { name: file.name, bytes });
      setup = { sheet: session.sheet, headerRow: session.headerRow, headers: session.headers, mapping: session.mapping, units: session.units, top: session.top };
      edits = {};
      step2();
    } catch (err) { step1(); }
  }

  // ---------- step 2 ----------
  function step2() {
    const s = session;
    const colOpts = setup.headers.map((h, i) => [i, `${String.fromCharCode(65 + (i % 26))}${i >= 26 ? Math.floor(i / 26) : ''}: ${h || '(blank)'}`]);
    const mappedCount = Object.values(setup.mapping).filter((v) => v !== null && v !== '').length;
    wiz.innerHTML = `${steps(2)}<div style="height:12px"></div>
      <div class="formrow">
        <div class="field"><label>${s.kind === 'pdf' ? 'Table or page' : 'Worksheet'}</label><select id="sheet">${opt(s.sheets.map((x) => [x.name, x.extracted ? `${x.name} (${x.rows - 1} rows)` : `${x.name} (${x.rows} rows${x.matched ? `, ${x.matched} columns recognised` : ''})`]), setup.sheet)}</select></div>
        <div class="field"><label>Header row</label><select id="hdr">${opt(setup.top.map((r, i) => [i, `Row ${i + 1}: ${r.filter((v) => v !== null && v !== '').slice(0, 5).join(' | ').slice(0, 70)}`]), setup.headerRow)}</select></div>
        <div class="field wide"><label>File</label><div class="calc">${esc(s.file)} · ${mappedCount} of ${s.fields.length} fields matched automatically</div></div>
      </div>
      ${s.extraction ? `<div class="notice ${s.extraction.sheets.length ? 'ok' : 'warn'}" style="margin-top:12px"><b>${s.extraction.sheets.length ? `Read from the ${s.kind === 'pdf' ? 'PDF' : 'workbook'}` : 'No programme tables recognised'}</b>
        <ul style="margin:6px 0 0 18px;padding:0">${s.extraction.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
        ${s.extraction.sheets.length ? `<div class="hint" style="margin-top:6px">The sheets named "Read from document" are already mapped to the fields below. Check the values in the next step; every row can be corrected there. To map a table yourself, pick another ${s.kind === 'pdf' ? 'page' : 'worksheet'}.</div>` : ''}</div>` : ''}
      <h2 style="margin-top:16px">Column mapping</h2>
      <div class="hint" style="margin-bottom:8px">Check each field. Units come from the header where it names them (for example "(ft)"), otherwise from the well's unit settings. Change them if the file uses other units.</div>
      <div class="mapgrid">${s.fields.map((f) => {
        const v = setup.mapping[f.key];
        const units = s.unitChoices[f.key];
        return `<div class="m ${f.required ? 'req' : ''} ${v === null || v === undefined ? 'unmapped' : ''} ${units ? '' : 'single'}"><label>${esc(f.label)}</label>
          <select data-map="${f.key}">${opt(colOpts, v, { blankLabel: '— not in file —' })}</select>
          ${units ? `<select data-unit="${f.key}">${opt(units.map((u) => [u, Units.label(u)]), setup.units[f.key])}</select>` : ''}</div>`;
      }).join('')}</div>
      <h2 style="margin-top:16px">First rows${s.kind === 'pdf' ? '' : ' of the sheet'}</h2>
      <div class="scroll" style="max-height:200px"><table class="compact"><tbody>${setup.top.map((r, i) => `<tr class="${i === Number(setup.headerRow) ? 'wrn' : ''}"><td class="muted">${i + 1}</td>${r.map((v) => `<td>${esc(v ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    footer('<button class="btn" id="back1">Back</button><span class="spacer"></span><button class="btn primary" id="next2">Check data →</button>');
    $('#sheet', wiz).onchange = async (e) => { setup = { ...setup, ...(await call('importSheetSetup', s.token, { sheet: e.target.value })) }; step2(); };
    $('#hdr', wiz).onchange = async (e) => { setup = { ...setup, ...(await call('importSheetSetup', s.token, { sheet: setup.sheet, headerRow: Number(e.target.value) })) }; step2(); };
    $$('[data-map]', wiz).forEach((el) => { el.onchange = () => { setup.mapping[el.dataset.map] = el.value === '' ? null : Number(el.value); el.closest('.m').classList.toggle('unmapped', el.value === ''); }; });
    $$('[data-unit]', wiz).forEach((el) => { el.onchange = () => { setup.units[el.dataset.unit] = el.value; }; });
    $('#back1', m.foot).onclick = step1;
    $('#next2', m.foot).onclick = () => step3();
  }

  const reqOpts = () => ({ sheet: setup.sheet, headerRow: setup.headerRow, mapping: setup.mapping, units: setup.units, edits, options });

  // ---------- step 3 ----------
  async function step3() {
    try { preview = await call('importPreview', session.token, reqOpts()); } catch (err) { return; }
    const s = preview.summary;
    const fieldsList = session.fields.filter((f) => setup.mapping[f.key] !== null && setup.mapping[f.key] !== undefined);
    const rows = onlyProblems ? preview.rows.filter((r) => r.errors.length || r.warnings.length) : preview.rows;
    wiz.innerHTML = `${steps(3)}
      <div class="summary">
        <div><b>${s.total}</b><span>Total records</span></div>
        <div class="good"><b>${s.valid}</b><span>Ready to import</span></div>
        <div class="${s.rejected ? 'bad' : ''}"><b>${s.rejected}</b><span>Rejected</span></div>
        <div class="${s.duplicates ? 'bad' : ''}"><b>${s.duplicates}</b><span>Duplicates</span></div>
        <div class="${s.missing_mandatory ? 'bad' : ''}"><b>${s.missing_mandatory}</b><span>Missing mandatory</span></div>
        <div class="${s.validation_errors ? 'bad' : ''}"><b>${s.validation_errors}</b><span>Validation errors</span></div>
        <div><b>${s.warnings}</b><span>Warnings</span></div>
      </div>
      ${preview.general.length ? `<div class="notice warn">${preview.general.map((g) => esc(g.message)).join('<br>')}</div>` : ''}
      <div class="toolbar"><label style="display:flex;gap:6px;align-items:center;margin:0;font-size:12.5px;color:var(--ink)"><input type="checkbox" id="onlyP" style="width:auto" ${onlyProblems ? 'checked' : ''}> Show only rows with problems</label>
        <span class="spacer"></span><span class="hint">Click a cell to correct it, then press Re-check. Corrections are applied to this import only; the original file is kept as it was.</span></div>
      <div class="scroll"><table class="compact data"><thead><tr><th>Row</th><th>Problems</th>${fieldsList.map((f) => `<th>${esc(f.label)}${session.unitChoices[f.key] ? ` <span class="u">(${esc(Units.label(setup.units[f.key]))})</span>` : ''}</th>`).join('')}</tr></thead>
        <tbody>${rows.slice(0, 1000).map((r) => {
          const bad = new Set(r.errors.map((e) => e.field).filter(Boolean));
          return `<tr class="${r.errors.length ? 'err' : r.warnings.length ? 'wrn' : ''}" data-i="${r.index}"><td class="muted">${r.row}</td>
            <td class="wrap">${r.errors.map((e) => `<div class="errs">✕ ${esc(e.message)}</div>`).join('')}${r.warnings.map((w) => `<div class="wrns">! ${esc(w.message)}</div>`).join('')}</td>
            ${fieldsList.map((f) => `<td contenteditable="true" data-f="${f.key}" class="${bad.has(f.key) ? 'cell-err' : ''}">${esc(edits[r.index] && f.key in edits[r.index] ? edits[r.index][f.key] : r.raw[f.key] ?? '')}</td>`).join('')}</tr>`;
        }).join('') || `<tr><td colspan="${fieldsList.length + 2}" class="empty">No problems found. All ${s.total} records are ready.</td></tr>`}</tbody></table></div>
      ${rows.length > 1000 ? `<div class="hint">Showing the first 1,000 of ${rows.length} rows.</div>` : ''}
      <div style="margin-top:10px;display:flex;gap:18px;flex-wrap:wrap">
        <label style="display:flex;gap:6px;align-items:center;margin:0;font-size:12.5px;color:var(--ink)"><input type="radio" name="mode" value="valid" checked style="width:auto"> Import the ${s.valid} valid records and record the ${s.rejected} rejected ones</label>
        <label style="display:flex;gap:6px;align-items:center;margin:0;font-size:12.5px;color:var(--ink)"><input type="radio" name="mode" value="all" style="width:auto"> All or nothing: import only if every record is valid</label>
      </div>`;
    footer(`<button class="btn" id="back2">Back</button><button class="btn" id="errRep" ${s.rejected ? '' : 'disabled'}>Download error report</button><button class="btn" id="recheck">Re-check</button>
      <span class="spacer"></span><button class="btn primary" id="commit" ${s.valid ? '' : 'disabled'}>Import ${s.valid} records</button>`);
    $('#onlyP', wiz).onchange = (e) => { onlyProblems = e.target.checked; step3(); };
    $$('td[contenteditable]', wiz).forEach((td) => {
      td.addEventListener('blur', () => {
        const i = Number(td.closest('tr').dataset.i);
        edits[i] = { ...(edits[i] || {}), [td.dataset.f]: td.textContent.trim() };
      });
      td.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); td.blur(); } });
    });
    $('#back2', m.foot).onclick = step2;
    $('#recheck', m.foot).onclick = () => step3();
    $('#errRep', m.foot).onclick = async () => downloadBytes(await call('importPreviewErrorReport', session.token, reqOpts()), `${module}-errors.xlsx`);
    $('#commit', m.foot).onclick = async (e) => {
      e.target.disabled = true;
      const mode = $('input[name=mode]:checked', wiz).value;
      try {
        const res = await call('importCommit', session.token, { ...reqOpts(), mode });
        step4(res);
        onDone(res);
      } catch (err) { e.target.disabled = false; }
    };
  }

  // ---------- step 4 ----------
  function step4(res) {
    const s = res.summary;
    wiz.innerHTML = `${steps(4)}<div class="notice ok" style="margin-top:12px">Import saved. The original file is kept with the import history.</div>
      <div class="summary">
        <div><b>${s.total}</b><span>Total records</span></div>
        <div class="good"><b>${s.imported}</b><span>Successfully imported</span></div>
        <div><b>${s.updated}</b><span>Updated existing</span></div>
        <div class="${s.rejected ? 'bad' : ''}"><b>${s.rejected}</b><span>Rejected</span></div>
        <div class="${s.duplicates ? 'bad' : ''}"><b>${s.duplicates}</b><span>Duplicates</span></div>
        <div class="${s.missing_mandatory ? 'bad' : ''}"><b>${s.missing_mandatory}</b><span>Missing mandatory</span></div>
        <div class="${s.validation_errors ? 'bad' : ''}"><b>${s.validation_errors}</b><span>Validation errors</span></div>
      </div>`;
    footer(`<button class="btn" id="rep" ${s.rejected ? '' : 'disabled'}>Download error report</button><span class="spacer"></span><button class="btn primary" id="fin">Close</button>`);
    $('#rep', m.foot).onclick = async () => downloadBytes(await call('importErrorReport', res.batch_id), `${module}-import-${res.batch_id}-errors.xlsx`);
    $('#fin', m.foot).onclick = m.close;
    toast(`Imported ${s.imported + s.updated} records`);
  }

  // A file already read elsewhere (the programme document reader): start at the column mapping.
  if (preloaded) {
    session = preloaded;
    setup = { sheet: preloaded.sheet, headerRow: preloaded.headerRow, headers: preloaded.headers, mapping: { ...preloaded.mapping }, units: { ...preloaded.units }, top: preloaded.top };
    step2();
  } else step1();
  return m;
}

// Import history panel for a module (and well).
async function importHistoryHtml(module, wellId) {
  const rows = await call('listImportHistory', { module, wellId: wellId || null });
  return `<div class="scroll" style="max-height:300px">${rows.length ? `<table class="compact data"><thead><tr><th>Date</th><th>File</th><th>By</th><th>Status</th><th class="num">Total</th><th class="num">Imported</th><th class="num">Updated</th><th class="num">Rejected</th><th></th></tr></thead><tbody>
    ${rows.map((b) => `<tr><td>${esc(b.created_at)}</td><td>${esc(b.original_name || '')}</td><td>${esc(b.created_by || '')}</td><td>${b.status === 'committed' ? '<span class="pill s-completed">Committed</span>' : b.status === 'undone' ? '<span class="pill s-superseded">Undone</span>' : `<span class="pill s-in-progress" title="${esc(b.message || '')}">Failed, rolled back</span>`}</td>
      <td class="num">${b.total_records}</td><td class="num">${b.imported_records}</td><td class="num">${b.updated_records}</td><td class="num">${b.rejected_records}</td>
      <td class="rowtools">${b.rejected_records ? `<button class="btn sm" data-rep="${b.id}">Error report</button>` : ''}${b.can_undo ? ` <button class="btn sm danger" data-undo="${b.id}">Undo</button>` : ''}${can('edit') ? ` <button class="btn sm" data-delh="${b.id}" data-st="${esc(b.status)}" title="Delete this line from the import history">Delete</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No imports yet.</div>'}</div>`;
}
function bindImportHistory(root, module, reload) {
  $$('[data-rep]', root).forEach((b) => { b.onclick = async () => downloadBytes(await call('importErrorReport', Number(b.dataset.rep)), `${module}-import-${b.dataset.rep}-errors.xlsx`); });
  $$('[data-undo]', root).forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Undo this import? Records it added are removed and records it changed get their earlier values back.')) return;
      await call('undoImport', Number(b.dataset.undo));
      toast('Import undone');
      reload();
    };
  });
  $$('[data-delh]', root).forEach((b) => {
    b.onclick = async () => {
      const kept = b.dataset.st === 'committed' ? ' The records this import brought in stay in the program; use Undo first if you also want them removed.' : '';
      if (!confirm(`Delete this line from the import history?${kept}`)) return;
      await call('deleteImportHistory', Number(b.dataset.delh));
      toast('Import history line deleted');
      reload();
    };
  });
}
window.S1 = S1;
window.importAcceptsPdf = importAcceptsPdf;
