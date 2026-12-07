'use strict';
/* global $, $$, esc, can, toast, secHead, RichText */
// 17.0 User remarks and 18.0 Daily service charges (sections of the daily report). They are saved with the report
// (src/stage2/dmr.js saveDmr) and go into GENERATE DMR: the fluid treatment remarks and the daily operational remarks
// into the remarks boxes, the mud engineer service and daily services lines into the charges and the inventory page.
// dm: { treatment, comments, engineering: [], services: [], suggest, currency, carried, sub }.

const DMR_MAX = { engineering: 5, services: 9 };

// A text box with formatting: font, size, bold, italic, underline and colour of the selected text (RichText runs).
function rtEditor(k, html, ro, placeholder, rows) {
  const opt = (v, l) => `<option value="${esc(v)}">${esc(l)}</option>`;
  return `<div class="rt" data-rt="${k}">${ro ? '' : `<div class="rt-bar">
      <select data-rtc="font" title="Font">${opt('', 'Font')}${RichText.FONTS.map((f) => opt(f, f)).join('')}</select>
      <select data-rtc="size" title="Font size (pt)">${opt('', 'Size')}${RichText.SIZES.map((z) => opt(z, z)).join('')}</select>
      <button type="button" class="btn sm" data-rtc="bold" title="Bold"><b>B</b></button><button type="button" class="btn sm" data-rtc="italic" title="Italic"><i>I</i></button><button type="button" class="btn sm" data-rtc="underline" title="Underline"><u>U</u></button>
      <label class="rt-col" title="Font colour">A<input type="color" data-rtc="color" value="#C00000"></label>
      <button type="button" class="btn sm" data-rtc="apply-color" title="Colour the selected text">Colour</button>
      <button type="button" class="btn sm" data-rtc="clear" title="Plain text for the selection">Clear formatting</button></div>`}
    <div class="rt-box" style="min-height:${rows * 1.5}em" ${ro ? '' : 'contenteditable="true"'} data-ph="${esc(placeholder)}">${html || ''}</div></div>`;
}

// The selection in a formatted box, kept while a toolbar control has the focus.
function rtKeep() {
  const s = window.getSelection();
  const n = s.rangeCount ? s.anchorNode : null;
  const el = n && (n.nodeType === 1 ? n : n.parentElement);
  if (el && el.closest('.rt-box')) rtKeep.range = s.getRangeAt(0).cloneRange();
}

function remarksTab(body, dm, cb) {
  const ro = !can('edit');
  body.innerHTML = `${secHead('ur', '<span class="muted sec-sub">Printed in the remarks of GENERATE DMR, with their fonts, sizes and colours</span>')}
    <div class="panel flat"><div class="toolbar"><h3 style="margin:0">Fluid treatment remarks</h3><span class="spacer"></span>${ro ? '' : '<button class="btn sm" data-fill="treatment">Fill from report</button>'}</div>
      ${rtEditor('treatment', dm.treatment_html, ro, 'Products added, treatment plan for the next 24 hours…', 8)}</div>
    <div class="panel flat"><div class="toolbar"><h3 style="margin:0">Daily operational remarks</h3><span class="spacer"></span>${ro ? '' : '<button class="btn sm" data-fill="comments">Fill from report</button>'}</div>
      ${rtEditor('comments', dm.comments_html, ro, 'Rig activities, operations for the next 24 hours…', 10)}</div>
    <ul class="hint"><li>Select text, then choose a font, a size, bold / italic / underline or a colour. "Clear formatting" makes the selection plain.</li>
      <li>"Fill from report" adds the products added and fluid moved (13.0, 14.0) or the time breakdown (9.0) of this report.</li></ul>`;
  if (ro) return;
  // The text in a box changed: keep its clean HTML and its plain text.
  const sync = (k) => {
    const box = $(`[data-rt="${k}"] .rt-box`, body);
    const runs = RichText.parse(box.innerHTML);
    dm[k] = RichText.plain(runs); dm[`${k}_html`] = runs.length ? RichText.toHtml(runs) : '';
    cb.changed();
  };
  const keep = rtKeep;
  if (!rtKeep.on) { document.addEventListener('selectionchange', rtKeep); rtKeep.on = true; }
  const restore = (box) => {
    const saved = rtKeep.range;
    box.focus();
    if (saved && box.contains(saved.commonAncestorContainer)) { const s = window.getSelection(); s.removeAllRanges(); s.addRange(saved); }
  };
  $$('.rt', body).forEach((rt) => {
    const k = rt.dataset.rt; const box = $('.rt-box', rt);
    box.addEventListener('input', () => sync(k));
    box.addEventListener('paste', (e) => { // pasted text comes in plain, then gets formatted here
      e.preventDefault();
      const t = (e.clipboardData || window.clipboardData).getData('text/plain');
      document.execCommand('insertText', false, t);
    });
    const run = (cmd, val) => {
      restore(box);
      document.execCommand('styleWithCSS', false, true);
      if (cmd === 'size') {
        document.execCommand('fontSize', false, '7');
        box.querySelectorAll('font[size="7"]').forEach((f) => { f.removeAttribute('size'); f.style.fontSize = `${val}pt`; });
        box.querySelectorAll('span').forEach((sp) => { if (sp.style.fontSize === 'xxx-large' || sp.style.fontSize === '-webkit-xxx-large') sp.style.fontSize = `${val}pt`; });
      } else if (cmd === 'font') document.execCommand('fontName', false, val);
      else if (cmd === 'color') document.execCommand('foreColor', false, val);
      else if (cmd === 'clear') document.execCommand('removeFormat');
      else document.execCommand(cmd);
      sync(k); keep();
    };
    $$('[data-rtc]', rt).forEach((c) => {
      const cmd = c.dataset.rtc;
      if (c.tagName === 'BUTTON') {
        c.addEventListener('mousedown', (e) => e.preventDefault());
        c.onclick = () => (cmd === 'apply-color' ? run('color', $('[data-rtc="color"]', rt).value) : run(cmd));
      } else if (cmd === 'color') c.addEventListener('change', () => run('color', c.value));
      else c.addEventListener('change', () => { if (c.value) run(cmd, c.value); c.value = ''; });
    });
  });
  $$('[data-fill]', body).forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.fill;
      const box = $(`[data-rt="${k}"] .rt-box`, body);
      const txt = (dm.suggest && dm.suggest[k]) || '';
      if (!txt) { toast(k === 'treatment' ? 'No products or fluid movements on this report.' : 'No time breakdown on this report.', true); return; }
      const add = esc(txt).replace(/\n/g, '<br>');
      box.innerHTML = box.textContent.trim() ? `${box.innerHTML}<br>${add}` : add;
      sync(k);
    };
  });
}

function chargesTab(body, dm, cb) {
  const ro = !can('edit');
  const cur = dm.currency || '';
  const kind = dm.sub === 'services' ? 'services' : 'engineering';
  const ls = dm[kind];
  const money = (v) => fmtCost(v);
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
