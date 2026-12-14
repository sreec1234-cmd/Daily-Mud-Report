'use strict';
/* exported WELL_FILE_NOTES, downloadWellFile, importWellFile */
/* global $, esc, call, toast, openModal, downloadBytes, fld, readFields, setWell, go, state */
// Well file (build 74): download everything of one well in one file, and import such a file as a well to look at.

// Shown under Tutorial notes of Daily reports, Wells and Well Master.
const WELL_FILE_NOTES = `<ul class="hint"><li>Download well file: one file (.dmrwell) with everything of the well: its setup, all its daily reports, and the products, fluids and engineers it uses. Keep it as a backup, or send it to someone who has this program. Nothing of the other wells and no passwords are in it.</li>
  <li>Import well file: adds the well of the file as a separate well, with all its reports, to check or go on with. Nothing already here is changed: if a well of that name is here, the imported one gets another name. Delete it when you no longer need it.</li>
  <li>The file is the well as it was when it was downloaded: later changes are not in it. To back up all the wells at once, use Settings → Back up database.</li></ul>`;

async function downloadWellFile(wellId, btn) {
  if (btn) btn.disabled = true;
  try {
    const f = await call('exportWellFile', Number(wellId));
    downloadBytes(f.bytes, f.name, 'application/octet-stream');
    toast(`Well file ready: ${f.name} (${f.reports} report${f.reports === 1 ? '' : 's'})`);
  } finally { if (btn) btn.disabled = false; }
}

function importWellFile() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = '.dmrwell'; inp.id = 'wellFileIn'; inp.className = 'hidden';
  document.body.appendChild(inp);
  inp.onchange = async () => {
    const file = inp.files[0];
    inp.remove();
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    confirmWellFile(bytes, await call('wellFileInfo', bytes), file.name);
  };
  inp.oncancel = () => inp.remove();
  inp.click();
}

function confirmWellFile(bytes, i, fileName) {
  const row = (k, v) => (v ? `<tr><td class="muted">${k}</td><td><b>${esc(v)}</b></td></tr>` : '');
  openModal({
    title: 'Import well file', size: 'small',
    body: `<table class="wf-info"><tbody>${row('File', fileName)}${row('Well', i.name)}${row('Rig', i.rig)}${row('Client', i.client)}${row('Field', i.field)}
        ${row('Daily reports', i.reports ? `${i.reports} (${i.first_date} to ${i.last_date})` : 'none')}${row('Downloaded', i.exported_at ? `${i.exported_at}${i.exported_by ? ` by ${i.exported_by}` : ''}` : '')}</tbody></table>
      ${i.exists ? `<div class="notice info">A well named <b>${esc(i.name)}</b> is already here. It is not changed: the file comes in as a separate well, under the name below.</div>` : ''}
      <div class="formrow">${fld({ k: 'name', label: 'Name of the imported well', req: true, cls: 'full' }, i.suggested_name)}</div>`,
    buttons: [{ label: 'Cancel' }, {
      label: 'Import', cls: 'primary',
      onClick: async (m) => {
        toast('Importing the well…');
        const r = await call('importWellFile', bytes, { name: readFields(m.body).name || '' });
        setWell(r.id); state.wellId = r.id; localStorage.setItem('wellId', r.id);
        toast(`${r.name} imported with ${r.reports} report${r.reports === 1 ? '' : 's'}`);
        go('reports');
        if (r.notes.length) openModal({ title: 'Well imported: please note', size: 'small', body: `<ul>${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`, buttons: ['spacer', { label: 'OK', cls: 'primary' }] });
      },
    }],
  });
}
