'use strict';
/* global $, $$, esc, can, toast, secHead, RichText, Spell */
// 17.0 User remarks and 18.0 Daily service charges (sections of the daily report). They are saved with the report
// (src/stage2/dmr.js saveDmr) and go into GENERATE DMR: the fluid treatment remarks and the daily operational remarks
// into the remarks boxes, the mud engineer service and daily services lines into the charges and the inventory page.
// dm: { treatment, comments, engineering: [], services: [], suggest, currency, carried, sub }.

const DMR_MAX = { engineering: 5, services: 9 };
// 18.0 Daily mud engineer service: the roles offered for the description.
const ENG_ROLES = ['Mud Supervisor', 'Mud Engineer', 'Night Mud Engineer'];

// A text box with formatting: font, size, bold, italic, underline, strikethrough, superscript / subscript and colour of
// the selected text, bullet and numbered lists, alignment and indent of its paragraphs, undo / redo (RichText).
function rtEditor(k, html, ro, placeholder, rows) {
  const opt = (v, l) => `<option value="${esc(v)}">${esc(l)}</option>`;
  const btn = (cmd, label, title) => `<button type="button" class="btn sm" data-rtc="${cmd}" title="${esc(title)}">${label}</button>`;
  return `<div class="rt" data-rt="${k}">${ro ? '' : `<div class="rt-bar">
      <select data-rtc="font" title="Font">${opt('', 'Font')}${RichText.FONTS.map((f) => opt(f, f)).join('')}</select>
      <select data-rtc="size" title="Font size (pt)">${opt('', 'Size')}${RichText.SIZES.map((z) => opt(z, z)).join('')}</select>
      <span class="rt-grp">${btn('bold', '<b>B</b>', 'Bold (Ctrl+B)')}${btn('italic', '<i>I</i>', 'Italic (Ctrl+I)')}${btn('underline', '<u>U</u>', 'Underline (Ctrl+U)')}${btn('strikeThrough', '<s>S</s>', 'Strikethrough')}${btn('superscript', 'X<sup>2</sup>', 'Superscript')}${btn('subscript', 'X<sub>2</sub>', 'Subscript')}</span>
      <span class="rt-grp"><label class="rt-col" title="Font colour">A<input type="color" data-rtc="color" value="#C00000"></label>${btn('apply-color', 'Colour', 'Colour the selected text')}</span>
      <span class="rt-grp">${btn('insertUnorderedList', ICON.ul, 'Bullet list')}${btn('insertOrderedList', ICON.ol, 'Numbered list')}${btn('outdent', ICON.outdent, 'Decrease indent (Shift+Tab)')}${btn('indent', ICON.indent, 'Increase indent (Tab)')}</span>
      <span class="rt-grp">${btn('justifyLeft', ICON.left, 'Align left')}${btn('justifyCenter', ICON.center, 'Align centre')}${btn('justifyRight', ICON.right, 'Align right')}${btn('justifyFull', ICON.justify, 'Justify')}</span>
      <span class="rt-grp">${btn('undo', '↶', 'Undo (Ctrl+Z)')}${btn('redo', '↷', 'Redo (Ctrl+Y)')}${btn('clear', 'Clear formatting', 'Plain text for the selection (lists and alignment stay)')}<button type="button" class="btn sm rt-spell" data-spell>ABC ✓</button></span></div>`}
    <div class="rt-box" style="min-height:${rows * 1.5}em" ${ro ? '' : 'contenteditable="true"'} data-ph="${esc(placeholder)}">${html || ''}</div></div>`;
}

// Toolbar icons (lines of text drawn as SVG).
const RT_ICON = (lines) => `<svg width="16" height="14" viewBox="0 0 16 14" aria-hidden="true" style="vertical-align:middle">${lines.map(([x1, x2], i) => `<line x1="${x1}" x2="${x2}" y1="${2 + i * 3.3}" y2="${2 + i * 3.3}" stroke="currentColor" stroke-width="1.6"/>`).join('')}</svg>`;
const ICON = {
  left: RT_ICON([[1, 15], [1, 10], [1, 15], [1, 8]]), center: RT_ICON([[1, 15], [4, 12], [1, 15], [5, 11]]),
  right: RT_ICON([[1, 15], [6, 15], [1, 15], [8, 15]]), justify: RT_ICON([[1, 15], [1, 15], [1, 15], [1, 15]]),
  ul: '<span style="font-size:13px">• ≡</span>', ol: '<span style="font-size:12px">1. ≡</span>',
  indent: '<span style="font-size:13px">→≡</span>', outdent: '<span style="font-size:13px">←≡</span>',
};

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
    <ul class="hint"><li>Select text, then choose a font, a size, bold / italic / underline / strikethrough, superscript / subscript or a colour. "Clear formatting" makes the selection plain.</li>
      <li>Bullets, numbering, indent (Tab / Shift+Tab) and alignment work on the paragraph the cursor is in. In the Excel DMR a list keeps its "•" / "1." and indents, and the box takes one alignment: the one of its paragraphs when they all have the same.</li>
      <li>Spell check ("ABC ✓"): click in a box and the misspelled words are underlined in red. Right-click one for suggestions or to add it to the dictionary (your Windows dictionary, shared with other programs). Words all in capitals are not checked. The button switches it on and off everywhere.</li>
      <li>"Fill from report" adds the products added and fluid moved (13.0, 14.0) or the time breakdown (8.0) of this report.</li></ul>`;
  if (ro) return;
  // The text in a box changed: keep its clean HTML and its plain text.
  const sync = (k) => {
    const box = $(`[data-rt="${k}"] .rt-box`, body);
    const runs = RichText.parse(box.innerHTML);
    dm[k] = RichText.plain(runs); dm[`${k}_html`] = runs.length ? RichText.sanitize(box.innerHTML) : '';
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
    box.addEventListener('keydown', (e) => { // Tab / Shift+Tab: indent, or a list item one level in / out
      if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      document.execCommand(e.shiftKey ? 'outdent' : 'indent');
      sync(k);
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
  $$('[data-spell]', body).forEach((b) => {
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.onclick = () => Spell.set(!Spell.isOn(), $('.rt-box', b.closest('.rt')));
  });
  Spell.paint();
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
  const qn = kind === 'engineering' ? 'Days' : 'Qty';
  const secs = dm.sections || [];
  const secName = (id) => { const s = secs.find((x) => Number(x.id) === Number(id)); return s ? s.label : 'no section'; };
  // Cumulative: this report and the earlier reports of the well, for the same description; and in the section picked.
  const key = (d) => String(d || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const prior = (l) => ((dm.prior || {})[kind] || {})[key(l.description)] || { qty: 0, by: {} };
  const fq = (v) => (Math.abs(v % 1) > 1e-9 ? v.toFixed(2) : String(v));
  const cumHtml = (l) => {
    if (!key(l.description)) return '';
    const p = prior(l); const q = Number(l.qty) || 0;
    const sid = l.section_id ?? dm.section_id; const sk = sid === null || sid === undefined ? 'none' : String(sid);
    const inSec = (p.by[sk] || 0) + q; const all = p.qty + q;
    return `<b>${esc(fq(all))}</b>${secs.length > 1 && Math.abs(inSec - all) > 1e-9 ? `<div class="small muted">${esc(fq(inSec))} in ${esc(secName(sid))}</div>` : ''}`;
  };
  // Mud engineer service: the description from a list (the usual roles and those used on earlier reports of the
  // well), or "Other…" to type one.
  const engList = (() => {
    const seen = new Set(); const out = [];
    for (const d of [...ENG_ROLES, ...Object.values((dm.prior || {}).engineering || {}).map((p) => p.name), ...dm.engineering.map((l) => l.description)]) {
      const s = String(d || '').trim(); if (!s || seen.has(key(s))) continue; seen.add(key(s)); out.push(s);
    }
    return out;
  })();
  const descCell = (l, i) => {
    if (kind !== 'engineering' || l._other) return `<span style="display:inline-flex;gap:4px"><input data-i="${i}" data-f="description" style="min-width:200px;text-align:left" value="${esc(l.description || '')}" placeholder="${kind === 'engineering' ? 'e.g. Mud Supervisor-2' : 'e.g. Solids control package'}" ${ro ? 'readonly' : ''}>${kind === 'engineering' && !ro ? `<button class="btn sm" type="button" data-dlist="${i}" title="Back to the list">List</button>` : ''}</span>`;
    const cur = String(l.description || '').trim();
    return `<select data-i="${i}" data-f="description" style="min-width:200px" ${ro ? 'disabled' : ''}><option value="" ${cur ? '' : 'selected'}>Choose…</option>${engList.map((d) => `<option value="${esc(d)}" ${key(d) === key(cur) ? 'selected' : ''}>${esc(d)}</option>`).join('')}<option value="__other">Other… (type it)</option></select>`;
  };
  const secSel = (l, i) => `<select data-i="${i}" data-f="section_id" ${ro ? 'disabled' : ''}>${secs.length ? '' : '<option value="">No sections in Well Master</option>'}${(l.section_id === null || l.section_id === undefined) && !dm.section_id && secs.length ? '<option value="">Pick the section</option>' : ''}${secs.map((s) => `<option value="${esc(s.id)}" ${Number(l.section_id ?? dm.section_id) === Number(s.id) ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select>`;
  // Build 90: the mud engineer service lines take the ME service rate of the Report header; a rate typed on a line is
  // its own (rate_manual) until "Use ME rate".
  const meRate = kind === 'engineering' && dm.me_rate !== null && dm.me_rate !== undefined ? Number(dm.me_rate) : null;
  const meOf = (l, i) => {
    if (meRate === null) return '';
    if (!l.rate_manual) return '<div class="small muted">ME rate</div>';
    return `<div class="small"><span class="muted">own rate</span>${ro ? '' : ` <button class="btn sm" type="button" data-merate="${i}" title="Take the ME service rate of the Report header">Use ME rate</button>`}</div>`;
  };
  body.innerHTML = `${secHead('sc', `<span class="muted sec-sub">Today: ${esc(money(total('engineering') + total('services')))} ${esc(cur)}</span>`)}
    ${kind === 'engineering' ? `<div class="notice ${meRate === null ? '' : 'ok'}">${meRate === null ? 'No ME service rate for this day yet: type it in the Report header (ME service rate / day), or validate a monthly engineering charge in Well configuration; the mud engineer service lines take it.' : `ME service rate of this day (Report header): <b>${esc(money(meRate))} ${esc(cur)}</b> per day${dm.me_charge && !dm.me_rate_manual ? ` (${esc(money(dm.me_charge.amount))} ${esc(cur)} per month ÷ ${dm.me_charge.days} days)` : ''}. Lines marked "ME rate" follow it; a rate typed on a line is its own.`}</div>` : ''}
    ${dm.carried ? '<div class="notice">The lines are carried from the previous report (services without the quantity): check them and save.</div>' : ''}
    <div class="seg" id="scSub">${['engineering', 'services'].map((k) => `<button data-ssub="${k}" class="${k === kind ? 'on' : ''}">${esc(label[k])} <span class="cnt">${dm[k].length}</span></button>`).join('')}</div>
    <div class="checks"><table class="edit compact" id="scT"><thead><tr><th>Description</th><th>Section charged</th><th class="num">${qn}</th><th class="num" title="This report and the earlier reports of the well (same description)">Cumulative ${qn.toLowerCase()}</th><th class="num">Rate${cur ? ` (${esc(cur)})` : ''}</th><th class="num">Cost${cur ? ` (${esc(cur)})` : ''}</th>${ro ? '' : '<th></th>'}</tr></thead><tbody>
      ${ls.map((l, i) => `<tr>
        <td>${descCell(l, i)}</td>
        <td>${secSel(l, i)}</td>
        <td><input data-i="${i}" data-f="qty" type="number" step="any" min="0" value="${esc(l.qty ?? '')}" ${ro ? 'readonly' : ''}></td>
        <td class="num calc" data-cum="${i}">${cumHtml(l)}</td>
        <td><input data-i="${i}" data-f="rate" type="number" step="any" min="0" value="${esc(rateIn(l.rate))}" ${ro ? 'readonly' : ''}>${meOf(l, i)}</td>
        <td class="num calc" data-cost="${i}">${money(cost(l))}</td>
        ${ro ? '' : `<td><button class="btn sm danger" data-del="${i}" title="Remove">✕</button></td>`}</tr>`).join('')}
      ${ls.length ? '' : `<tr><td colspan="7" class="empty">No ${esc(label[kind].toLowerCase())} lines on this report.</td></tr>`}</tbody>
      <tfoot><tr><td colspan="5"><b>Total</b></td><td class="num" id="scTot">${money(total(kind))}</td>${ro ? '' : '<td></td>'}</tr></tfoot></table></div>
    ${ro ? '' : `<div class="toolbar" style="margin-top:8px"><button class="btn sm primary" id="scAdd" ${ls.length >= DMR_MAX[kind] ? 'disabled' : ''}>+ Add line</button><span class="muted">The DMR has ${DMR_MAX[kind]} rows.</span></div>`}
    <ul class="hint">${kind === 'engineering' ? '<li>Rate: the ME service rate of the day, in the Report header at the top of the report: the monthly engineering charge of Well configuration ÷ the days of the month, or typed there. Change it there and every line marked "ME rate" changes with it; the daily and cumulative charges and GENERATE DMR follow. Type a rate on a line to give that line a rate of its own.</li>' : ''}<li>Cost = ${kind === 'engineering' ? 'days' : 'quantity'} × rate. The lines go into the charges of GENERATE DMR, with the quantity to date on its inventory page.</li>
      <li>Section charged: the hole section the ${kind === 'engineering' ? 'days are' : 'service is'} charged to (sections of Well Master); it starts as the section of this report. The interval cost of the DMR adds the lines charged to the section of the report.</li>
      <li>Cumulative ${qn.toLowerCase()}: this report and the earlier reports of the well with the same description; under it, the ${qn.toLowerCase()} in the section charged when that is less.</li></ul>`;
  $$('#scT [data-i]', body).forEach((inp) => {
    inp[inp.tagName === 'SELECT' ? 'onchange' : 'oninput'] = () => {
      const l = ls[Number(inp.dataset.i)];
      const f = inp.dataset.f;
      if (f === 'description' && inp.value === '__other') { l._other = true; l.description = ''; chargesTab(body, dm, cb); const el = $(`#scT input[data-i="${inp.dataset.i}"][data-f="description"]`, body); if (el) el.focus(); return; }
      l[f] = f === 'description' ? inp.value : inp.value === '' ? null : Number(inp.value);
      // A rate typed on a mud engineer line is its own; typed back to the ME rate (or blank), it follows the ME rate again.
      if (f === 'rate' && kind === 'engineering' && meRate !== null) {
        if (l.rate === null || Math.abs(l.rate - meRate) < 1e-4) { delete l.rate_manual; if (l.rate === null) l.rate = meRate; } else l.rate_manual = true;
      }
      const c = $(`[data-cost="${inp.dataset.i}"]`, body);
      if (c) c.textContent = money(cost(l));
      const cu = $(`[data-cum="${inp.dataset.i}"]`, body);
      if (cu) cu.innerHTML = cumHtml(l);
      $('#scTot', body).textContent = money(total(kind));
      $('.sec-sub', body).textContent = `Today: ${money(total('engineering') + total('services'))} ${cur}`;
      cb.changed();
    };
  });
  $$('[data-merate]', body).forEach((b) => { b.onclick = () => { const l = ls[Number(b.dataset.merate)]; delete l.rate_manual; l.rate = meRate; cb.changed(); chargesTab(body, dm, cb); }; });
  $$('[data-dlist]', body).forEach((b) => { b.onclick = () => { delete ls[Number(b.dataset.dlist)]._other; chargesTab(body, dm, cb); }; });
  $$('[data-del]', body).forEach((b) => { b.onclick = () => { ls.splice(Number(b.dataset.del), 1); cb.changed(); chargesTab(body, dm, cb); }; });
  if ($('#scAdd', body)) $('#scAdd', body).onclick = () => { ls.push({ description: '', section_id: dm.section_id || null, qty: kind === 'engineering' ? 1 : null, rate: meRate }); cb.changed(); chargesTab(body, dm, cb); };
  $$('[data-ssub]', body).forEach((b) => { b.onclick = () => { dm.sub = b.dataset.ssub; chargesTab(body, dm, cb); }; });
}
