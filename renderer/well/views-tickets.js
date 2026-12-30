'use strict';
/* global $, $$, esc, call, toast, can, downloadBytes, rcMoney, rcDate, RC */
// RECAP → Monthly tickets (Build 98): the service ticket, the engineering ticket and the OBM tracking sheet of a month,
// filled from the saved daily reports (src/stage2/tickets.js) and saved in the company's Excel layouts. What the reports
// do not hold is typed here and kept with the well; every change is saved at once.

const TKT = { tab: 'service', open: true };
const TKT_KINDS = [['service', 'Service ticket'], ['engineering', 'Engineering ticket'], ['obm', 'OBM tracking']];
// Fields of the header: key, label, tickets they are printed on.
const TKT_FIELDS = [
  ['contract', 'Contract number', ['service', 'engineering', 'obm']], ['job_no', 'Job ticket number', ['service']],
  ['sof_service', 'SOF number, service ticket', ['service']], ['sof_eng', 'SOF number, engineering ticket', ['engineering']],
  ['mud_engineer', 'Mud engineer', ['service', 'engineering', 'obm']], ['superintendent', 'KOC drilling superintendent', ['service', 'engineering']],
  ['drilling_engineer', 'KOC drilling engineer', ['service', 'obm']], ['company_man', 'KOC company man', ['obm']],
];

async function ticketSave(wellId, kinds) {
  for (const k of kinds) {
    const out = await call('generateMonthlyTicket', wellId, RC.month, k);
    downloadBytes(out.bytes, out.filename);
    toast(out.missing ? `Saved ${out.filename}. ${out.missing} field${out.missing === 1 ? ' is' : 's are'} still blank: see the checks.` : `Saved ${out.filename}`);
  }
}

async function ticketRecap(body, wellId, opts) {
  const edit = can('edit');
  let d = await call('getMonthlyTickets', wellId, RC.month);
  let seq = 0;
  const dis = edit ? '' : 'disabled';
  const q = (v) => (v === null || v === undefined ? '' : String(v));
  const kd = (v) => rcMoney(v, d.currency || 'KWD');

  // One change: into what was typed for the month, saved, and the page drawn again with the new figures.
  async function change(fn) {
    const s = JSON.parse(JSON.stringify(d.saved)); fn(s);
    try { d = await call('saveMonthlyTicket', wellId, RC.month, s); } catch (e) { /* call() has said it: the page goes back to what is saved */ }
    draw();
  }

  const input = (k, v, o = {}) => `<input data-k="${esc(k)}" value="${esc(q(v))}" ${o.type ? `type="${o.type}"` : ''} ${o.ph ? `placeholder="${esc(o.ph)}"` : ''} ${o.cls ? `class="${o.cls}"` : ''} ${o.list ? `list="${o.list}"` : ''} ${o.label ? `aria-label="${esc(o.label)}"` : ''} ${dis}>`;

  function details() {
    return `<div class="tkt-fields">${TKT_FIELDS.map(([k, label, on]) => {
      const val = d.header[k]; const typed = !!d.saved.header[k]; const here = on.includes(TKT.tab);
      const src = typed || !val ? '' : k === 'mud_engineer' || k === 'company_man' ? 'from the daily report' : 'from the month before';
      return `<div class="field ${here ? '' : 'tkt-off'}"><label>${esc(label)}${src ? ` <span class="muted small">${src}</span>` : ''}</label>${input(`h.${k}`, val, { ph: d.suggest[k] ? `last month: ${d.suggest[k]}` : 'not in the daily reports', cls: here && !val ? 'tkt-miss' : '' })}</div>`;
    }).join('')}</div>`;
  }
  function checks() {
    const mine = d.checks.filter((c) => c.kind === 'all' || c.kind === TKT.tab);
    const miss = mine.filter((c) => c.level === 'missing'); const warn = mine.filter((c) => c.level === 'warn'); const info = mine.filter((c) => c.level === 'info');
    if (!mine.length) return '<div class="tkt-ok">Everything on this ticket is filled in.</div>';
    return `<div class="tkt-checks">
      ${miss.length ? `<div class="tkt-c miss"><b>Still to type (${miss.length}), left blank in the file</b><ul>${miss.map((c) => `<li>${esc(c.text)}</li>`).join('')}</ul></div>` : ''}
      ${warn.length ? `<div class="tkt-c warn"><b>Please check</b><ul>${warn.map((c) => `<li>${esc(c.text)}</li>`).join('')}</ul></div>` : ''}
      ${info.length ? `<div class="tkt-c">${info.map((c) => esc(c.text)).join('<br>')}</div>` : ''}</div>`;
  }

  // ---------- the parts that can be changed, per ticket ----------
  function service() {
    const own = [...new Map(d.products.filter((p) => !p.in_list).map((p) => [p.name, p])).values()];
    return `<div class="tkt-row"><div class="field"><label>Crane charge (KWD), optional</label>${input('crane', d.crane, { type: 'number' })}</div>
      ${own.map((p) => `<div class="field"><label>KOC description of ${esc(p.name)}</label>${input(`koc.${p.name}`, p.koc, { cls: p.koc ? '' : 'tkt-miss' })}</div>`).join('')}</div>
      <p class="hint">${d.products.length} product line${d.products.length === 1 ? '' : 's'}. Quantities and prices are those of 13.0 Daily transaction: to change one, change the daily report. The crane charge is written beside the consumption sheet, as in your file.</p>`;
  }
  function engineering() {
    const day = (r, x) => {
      const v = r.days[x]; const out = x < d.from || x > d.to;
      const changed = !r.extra && (v || 0) !== (r.from_reports[x] || 0);
      return `<td class="${changed ? 'tkt-ch' : ''}">${out ? '' : input(`day|${r.key}|${x}`, v ?? '', { label: `${r.name || 'Engineer'}, ${x}` })}</td>`;
    };
    return `<div class="checks"><table class="data compact tkt-days"><thead><tr><th>Name</th><th>Position</th><th class="num">Rate / day</th>${d.days.map((x) => `<th>${Number(x.slice(8))}</th>`).join('')}<th class="num">Days</th><th class="num">Cost (KWD)</th><th></th></tr></thead><tbody>
      ${d.engineers.map((r, i) => { const ex = r.extra ? Number(r.key.split(':')[1]) : null; return `<tr><td class="tkt-name">${r.extra ? input(`ex|${ex}|name`, r.name, { ph: 'Name' }) : esc(r.name || '(no engineer in the report)')}</td>
        <td class="tkt-pos">${input(r.extra ? `ex|${ex}|position` : `pos|${r.key}`, r.position, { ph: 'Position', label: `Position, row ${i + 1}` })}</td>
        <td class="num">${r.extra ? input(`ex|${ex}|rate`, r.rate, { ph: 'Rate' }) : esc(kd(r.rate))}</td>${d.days.map((x) => day(r, x)).join('')}<td class="num"><b>${esc(q(r.total))}</b></td><td class="num">${esc(kd((r.rate || 0) * r.total))}</td>
        <td>${r.extra && edit ? `<button class="link" type="button" data-exdel="${ex}" title="Remove this line">×</button>` : ''}</td></tr>`; }).join('') || `<tr><td colspan="${d.days.length + 6}" class="empty">No engineer in the reports of this period.</td></tr>`}</tbody></table></div>
      ${edit ? '<button class="btn sm" type="button" id="tkAddEng">+ Add an engineer</button>' : ''}
      <p class="hint">Days are the engineers of the daily report with the days charged in 18.0. A day changed here is marked and changes the ticket only, not the daily report; 0 takes the day off.</p>`;
  }
  function obm() {
    const side = (s, title, note) => {
      const rows = d.obm[s];
      return `<h3>${title}</h3><div class="checks"><table class="data compact tkt-obm"><thead><tr><th></th><th>Date</th><th>${note}</th><th>OBM type</th><th class="num">MW (ppg)</th><th class="num">Rate (KD/bbl)</th><th class="num">Volume (bbl)</th><th class="num">Cost (KWD)</th></tr></thead><tbody>
      ${rows.map((l) => {
        const cost = l.rate !== null && l.volume !== null ? kd(l.rate * l.volume) : '';
        if (l.extra) { const i = Number(l.key.split(':')[1]); const f = (k, o) => input(`ox|${i}|${k}`, l[k], o);
          return `<tr><td>${edit ? `<button class="link" type="button" data-oxdel="${i}" title="Remove this line">×</button>` : ''}</td><td>${f('date', { type: 'date' })}</td><td>${f('note')}</td><td class="tkt-type">${f('type', { list: 'tkTypes', ph: 'choose or type' })}</td><td class="num">${f('mw')}</td><td class="num">${f('rate')}</td><td class="num">${f('volume')}</td><td class="num">${esc(cost)}</td></tr>`; }
        return `<tr class="${l.include ? '' : 'tkt-out'}"><td><input type="checkbox" data-inc="${esc(l.key)}" ${l.include ? 'checked' : ''} ${dis} aria-label="On the ticket"></td><td>${esc(rcDate(l.date))}</td><td>${input(`note|${l.key}`, l.note, { cls: l.note || !l.include ? '' : 'tkt-miss', label: `${note}, ${l.date}` })}</td>
          <td>${esc(l.type || '(no fluid on the line)')}</td><td class="num">${l.mw === null ? '' : l.mw.toFixed(1)}</td><td class="num">${esc(kd(l.rate))}</td><td class="num">${l.volume.toLocaleString('en-US', { minimumFractionDigits: 2 })}</td><td class="num">${esc(cost)}</td></tr>`;
      }).join('') || `<tr><td></td><td colspan="7" class="muted">Nothing in the daily reports of this period.</td></tr>`}</tbody>
      <tfoot><tr><th></th><th colspan="5">Total on the ticket</th><th class="num">${d.totals[`obm_${s}_bbl`].toLocaleString('en-US', { minimumFractionDigits: 2 })}</th><th class="num">${esc(kd(d.totals[`obm_${s}`]))}</th></tr></tfoot></table></div>
      ${edit ? `<button class="btn sm" type="button" data-oxadd="${s}">+ Add a line</button>` : ''}`;
    };
    return `<datalist id="tkTypes">${d.obm.price_list.map((p) => `<option value="${esc(p.type)}"></option>`).join('')}</datalist>
      ${side('in', 'OBM delivered', 'Delivery note')}${side('out', 'OBM backload', 'Loading note no.')}
      <div class="field" style="margin-top:10px"><label>Remarks</label>${input('remarks', d.obm.remarks)}</div>
      <p class="hint">Whole mud received and sent back in 13.0 Daily transaction, one line per day, fluid, rate and delivery note. The volumes received into several tanks are added up.</p>`;
  }

  async function preview() {
    const view = $('#tkView'); if (!view) return;
    const my = ++seq;
    try {
      const p = await call('previewMonthlyTicket', wellId, RC.month, TKT.tab);
      if (my !== seq || !$('#tkView')) return;
      let page = Math.min(TKT.page || 0, p.pages.length - 1);
      view.innerHTML = `${p.pages.length > 1 ? `<div class="dmr-prev-bar"><div class="seg">${p.pages.map((pg, i) => `<button type="button" class="btn sm" data-pg="${i}">${esc(pg.name)}</button>`).join('')}</div></div>` : ''}<div class="dmr-prev-view tkt-view"><div class="dmr-prev-scale"></div></div>`;
      const pv = $('.dmr-prev-view', view); const sc = $('.dmr-prev-scale', view);
      const show = () => {
        const pg = p.pages[page]; sc.innerHTML = pg.html;
        const s = Math.min(1.1, (pv.clientWidth - 24) / pg.width); const el = sc.firstElementChild;
        el.style.transform = `scale(${s})`; el.style.transformOrigin = '0 0'; sc.style.width = `${pg.width * s}px`; sc.style.height = `${pg.height * s}px`;
        $$('[data-pg]', view).forEach((b) => b.classList.toggle('on', Number(b.dataset.pg) === page));
      };
      $$('[data-pg]', view).forEach((b) => { b.onclick = () => { page = Number(b.dataset.pg); TKT.page = page; show(); }; });
      requestAnimationFrame(show);
    } catch (err) { if (my === seq) view.innerHTML = `<div class="notice">${esc(err.message)}</div>`; }
  }

  function apply(k, v) {
    const t = v.trim(); const n = t === '' ? null : Number(t.replace(/,/g, ''));
    const number = () => { if (n !== null && !(Number.isFinite(n) && n >= 0)) { toast('Type a number.', true); draw(); return false; } return true; };
    if (k.startsWith('h.')) return change((s) => { const f = k.slice(2); if (t && t !== d.defaults[f]) s.header[f] = t; else delete s.header[f]; });
    if (k === 'crane') return number() && change((s) => { s.crane = n || null; });
    if (k === 'remarks') return change((s) => { s.obm.remarks = t; });
    if (k.startsWith('koc.')) return change((s) => { s.koc[k.slice(4)] = t; });
    if (k.startsWith('note|')) return change((s) => { s.obm.note[k.slice(5)] = t; });
    if (k.startsWith('pos|')) return change((s) => { s.engineers.position[k.slice(4)] = t; });
    if (k.startsWith('ox|')) {
      const [, i, f] = k.split('|');
      if (['mw', 'rate', 'volume'].includes(f) && !number()) return null;
      return change((s) => {
        const l = s.obm.extra[Number(i)]; l[f] = ['mw', 'rate', 'volume'].includes(f) ? n : t || null;
        const p = f === 'type' && d.obm.price_list.find((x) => x.type === t); if (p) { l.mw = p.mw; l.rate = p.rate; }
      });
    }
    if (k.startsWith('ex|')) { const [, i, f] = k.split('|'); if (f === 'rate' && !number()) return null; return change((s) => { s.engineers.extra[Number(i)][f] = f === 'rate' ? n : t || null; }); }
    if (k.startsWith('day|')) {
      if (!number()) return null;
      const x = k.slice(-10); const key = k.slice(4, -11); const r = d.engineers.find((e) => e.key === key);
      return change((s) => {
        const days = r.extra ? s.engineers.extra[Number(key.split(':')[1])].days : (s.engineers.days[key] = s.engineers.days[key] || {});
        // A day set back to what the report has is no longer a change.
        if (r.extra ? !n : (n || 0) === (r.from_reports[x] || 0)) delete days[x]; else days[x] = n || 0;
      });
    }
    return null;
  }

  function draw() {
    if (!body.isConnected) return;
    const ae = document.activeElement; const focus = ae && body.contains(ae) ? ae.dataset.k : null;
    const T = d.totals; const net = `${kd(T.obm_in)} delivered${T.obm_out ? `, ${kd(T.obm_out)} backload` : ''}`;
    const sub = { service: `${kd(T.products)} KWD`, engineering: `${kd(T.engineering)} KWD`, obm: T.obm_in || T.obm_out ? `${net} KWD` : 'No OBM in this period' };
    const left = (k) => d.checks.filter((c) => c.level === 'missing' && (c.kind === 'all' || c.kind === k)).length;
    body.innerHTML = `<div class="tkt-tabs" role="tablist">${TKT_KINDS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${k === TKT.tab}" data-tk="${k}" class="${k === TKT.tab ? 'on' : ''}"><b>${esc(l)}</b><span>${esc(sub[k])}</span><em class="${left(k) ? 'miss' : 'ok'}">${left(k) ? `${left(k)} to type` : 'complete'}</em></button>`).join('')}
        <span class="spacer"></span><div class="tkt-save"><button class="btn primary" id="tkSave" type="button">Save as Excel</button><button class="btn" id="tkAll" type="button">Save all three</button></div></div>
      <div class="panel tkt-panel"><h3>Details of the ticket <span class="muted small">${edit ? (d.saved_at ? `saved ${esc(d.saved_at)}` : 'saved as you type') : 'read only'}</span></h3>${details()}${{ service, engineering, obm }[TKT.tab]()}${checks()}</div>
      <div id="tkView"><div class="empty">Preparing the preview…</div></div>`;
    $$('[data-tk]', body).forEach((b) => { b.onclick = () => { TKT.tab = b.dataset.tk; TKT.page = 0; draw(); }; });
    $$('[data-k]', body).forEach((el) => { el.onchange = () => apply(el.dataset.k, el.value); });
    $$('[data-inc]', body).forEach((el) => { el.onchange = () => change((s) => { s.obm.include[el.dataset.inc] = el.checked; }); });
    $$('[data-oxadd]', body).forEach((b) => { b.onclick = () => change((s) => { s.obm.extra.push({ side: b.dataset.oxadd, date: d.to }); }); });
    $$('[data-oxdel]', body).forEach((b) => { b.onclick = () => change((s) => { s.obm.extra.splice(Number(b.dataset.oxdel), 1); }); });
    $$('[data-exdel]', body).forEach((b) => { b.onclick = () => change((s) => { s.engineers.extra.splice(Number(b.dataset.exdel), 1); }); });
    if ($('#tkAddEng')) $('#tkAddEng').onclick = () => change((s) => { s.engineers.extra.push({ name: '', position: 'Mud Engineer', rate: (d.engineers[0] || {}).rate ?? null, days: {} }); });
    const save = async (b, kinds) => { b.disabled = true; try { await ticketSave(wellId, kinds); } catch (e) { /* said by call() */ } finally { b.disabled = false; } };
    $('#tkSave').onclick = (e) => save(e.currentTarget, [TKT.tab]);
    $('#tkAll').onclick = (e) => save(e.currentTarget, TKT_KINDS.map(([k]) => k));
    if ($('#tkFrom')) { $('#tkFrom').value = d.from; $('#tkTo').value = d.to; }
    if (focus) { const el = $$('[data-k]', body).find((x) => x.dataset.k === focus); if (el) { el.focus(); if (el.select && el.type !== 'date') el.select(); } }
    preview();
  }

  const last = d.days[d.days.length - 1];
  opts.innerHTML = `<div class="field"><label>Month of the tickets</label><input type="month" id="tkMonth" value="${esc(RC.month)}"></div>
    <div class="field"><label>Ticket period from</label><input type="date" id="tkFrom" min="${d.days[0]}" max="${last}" value="${d.from}" ${dis}></div>
    <div class="field"><label>Ticket period to</label><input type="date" id="tkTo" min="${d.days[0]}" max="${last}" value="${d.to}" ${dis}></div>`;
  $('#tkMonth').onchange = (e) => { if (!e.target.value) { e.target.value = RC.month; return; } RC.month = e.target.value; RC.from = null; RC.to = null; ticketRecap(body, wellId, opts).catch(() => {}); };
  const per = () => change((s) => { s.from = $('#tkFrom').value || null; s.to = $('#tkTo').value || null; });
  $('#tkFrom').onchange = per; $('#tkTo').onchange = per;
  draw();
}
