'use strict';
/* global $, $$, esc, go, main, state, S2_TABS, dayLabel */
// Build 97: the navigation panel, the top bar and Find (Ctrl+K).
// - The panel: pages in six groups that open and close. The group of the page open is always open. Ctrl+B narrows the
//   panel to icons. Both choices are kept for the next start.
// - The top bar: where you are, Find, light / dark, your account, Close.
// - Find: pages, the sections 1.0 to 18.0 of the report open (or of the latest report of the well) and its reports.
window.Shell = (function shell() {
  const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v === null || v === undefined ? d : v; } catch (e) { return d; } };
  const keep = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* not kept */ } };

  // ---------- groups ----------
  const groups = $$('.nav-group');
  const open = { daily: true, wells: true, ...read('dmrNavGroups', {}) };
  const setGroup = (g, on) => { g.classList.toggle('shut', !on); $('.nav-head', g).setAttribute('aria-expanded', String(on)); };
  groups.forEach((g) => {
    setGroup(g, !!open[g.dataset.group]);
    $('.nav-head', g).onclick = () => { const on = g.classList.contains('shut'); open[g.dataset.group] = on; setGroup(g, on); keep('dmrNavGroups', open); };
  });
  const textOf = (b) => $('.nav-tx', b).textContent;
  $$('.nav').forEach((b) => { b.title = textOf(b); });

  // ---------- narrow panel ----------
  // A small window starts with the narrow panel, until the user chooses.
  let choice = read('dmrNavRail', null);
  const rail = () => {
    const on = choice === null ? window.innerWidth < 1280 : !!choice;
    document.body.classList.toggle('rail', on);
    $('#railBtn').setAttribute('aria-expanded', String(!on));
    return on;
  };
  const toggleRail = () => { choice = !rail(); keep('dmrNavRail', choice); rail(); window.dispatchEvent(new Event('resize')); };
  $('#railBtn').onclick = toggleRail;
  window.addEventListener('resize', rail);
  rail();

  // ---------- where you are ----------
  const crumbs = (view, last) => {
    const nav = $('.nav.active');
    const g = nav && $('.nav-head span', nav.closest('.nav-group'));
    const parts = [g ? `<span>${esc(g.textContent)}</span>` : '', nav ? (last ? `<button type="button" class="crumb-go">${esc(textOf(nav))}</button>` : `<b>${esc(textOf(nav))}</b>`) : '', last ? `<b>${esc(last)}</b>` : ''].filter(Boolean);
    $('#crumbs').innerHTML = parts.join('<i aria-hidden="true">/</i>');
    const back = $('.crumb-go', $('#crumbs')); if (back) back.onclick = () => go(nav.dataset.view);
  };
  // A page deeper than its menu entry (a report, a well, a BHA screen) adds its own heading.
  const view = (v) => {
    const nav = $('.nav.active');
    // A group opened only for its page closes again when the page is left.
    groups.forEach((g) => setGroup(g, !!open[g.dataset.group] || (nav && g.contains(nav))));
    if (nav) nav.scrollIntoView({ block: 'nearest' });
    crumbs(v, null);
  };
  const shown = (v) => {
    const nav = $('.nav.active');
    const h = $('h1', main);
    if (nav && nav.dataset.view !== v && h) crumbs(v, h.textContent.trim());
  };

  // ---------- Find ----------
  let box = null;
  const shut = () => { if (box) { box.remove(); box = null; $('#findBtn').focus(); } };
  async function find() {
    if (box || $('.login-wrap') || $('.modal-back')) return;
    const list = $$('.nav:not(.hidden)').map((b) => ({ kind: $('.nav-head span', b.closest('.nav-group')).textContent, text: textOf(b), icon: $('use', b).getAttribute('href'), run: () => go(b.dataset.view) }));
    box = document.createElement('div');
    box.className = 'find-back';
    box.innerHTML = `<div class="find" role="dialog" aria-label="Find a page or report"><div class="find-in"><svg class="i" aria-hidden="true"><use href="#i-search"/></svg><input id="findQ" type="text" autocomplete="off" placeholder="Page, report section, report number or date" aria-controls="findList"></div>
      <div class="find-list" id="findList" role="listbox"></div><div class="find-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> choose</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div></div>`;
    document.body.appendChild(box);
    const q = $('#findQ', box); const out = $('#findList', box);
    let at = 0; let hits = [];
    const mark = () => $$('.find-row', out).forEach((r, i) => { r.classList.toggle('on', i === at); r.setAttribute('aria-selected', String(i === at)); if (i === at) r.scrollIntoView({ block: 'nearest' }); });
    const run = (i) => { const h = hits[i]; if (!h) return; shut(); h.run(); };
    const draw = () => {
      const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
      hits = list.filter((x) => { const t = `${x.text} ${x.kind} ${x.more || ''}`.toLowerCase(); return words.every((w) => t.includes(w)); });
      // What the words start is put first: "mud p" gives Mud properties before Approved mud programme.
      const lead = words.join(' ');
      if (lead) hits.sort((a, b) => b.text.toLowerCase().startsWith(lead) - a.text.toLowerCase().startsWith(lead));
      hits = hits.slice(0, 60); at = 0;
      out.innerHTML = hits.length ? hits.map((h, i) => `<div class="find-row" role="option" data-i="${i}">${h.no ? `<span class="find-no">${esc(h.no)}</span>` : `<svg class="i" aria-hidden="true"><use href="${esc(h.icon)}"/></svg>`}<span class="find-tx">${esc(h.text)}</span><span class="find-kind">${esc(h.kind)}</span></div>`).join('')
        : '<div class="find-none">Nothing found. Try a page name, for example "pits", or a report date.</div>';
      mark();
    };
    out.onclick = (e) => { const r = e.target.closest('.find-row'); if (r) run(Number(r.dataset.i)); };
    out.onmousemove = (e) => { const r = e.target.closest('.find-row'); if (r && Number(r.dataset.i) !== at) { at = Number(r.dataset.i); $$('.find-row', out).forEach((x, i) => x.classList.toggle('on', i === at)); } };
    box.onmousedown = (e) => { if (e.target === box) shut(); };
    box.onkeydown = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); shut(); } else if (e.key === 'Enter') { e.preventDefault(); run(at); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (hits.length) { at = (at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length; mark(); } } else if (e.key === 'Tab') e.preventDefault();
    };
    q.oninput = draw;
    draw(); q.focus();
    // The sections and reports arrive a moment later.
    const mine = box;
    const reps = state.wellId ? await window.api.db('listReports', state.wellId).catch(() => []) : [];
    if (box !== mine) return;
    const inReport = state.view === 'report' && $('#s2tabs');
    if (inReport || reps.length) {
      const seen = new Set();
      S2_TABS.forEach(([key, no, name]) => {
        if (seen.has(name)) return; seen.add(name);
        // In a report the section opens in place, so nothing typed is lost; elsewhere the latest report opens there.
        list.push({ kind: inReport ? 'This report' : `Report #${reps[0].report_no}`, no, text: name, more: no, run: () => { const b = inReport && $(`#s2tabs [data-t="${key}"]`); if (b) { b.click(); $('#secs').scrollIntoView(); } else go('report', { id: reps[0].id, tab: key }); } });
      });
    }
    reps.forEach((r) => list.push({ kind: 'Daily report', icon: '#i-reports', text: `Report #${r.report_no} · ${dayLabel(r.report_date)}`, more: `${r.report_date} ${r.activity || ''} ${r.hole_size || ''} ${r.mud_type || ''}`, run: () => go('report', { id: r.id }) }));
    if (q.value) draw(); else { const was = at; draw(); at = was; mark(); }
  }
  $('#findBtn').onclick = find;
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    const k = e.key.toLowerCase();
    if (k === 'k') { e.preventDefault(); find(); }
    // Ctrl+B is bold in the remarks.
    if (k === 'b' && !(e.target && e.target.isContentEditable)) { e.preventDefault(); toggleRail(); }
  });
  return { view, shown, find };
}());
