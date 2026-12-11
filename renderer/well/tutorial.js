'use strict';
/* global openModal, esc, $, $$ */
// Tutorial notes and zoom (build 73), on every page: a small bar at the bottom right.
// - Tutorial notes: the notes of the page or report tab open (the "hint" lists and paragraphs, kept out of the page
//   itself), in a pop-up window.
// - Zoom out / in / back to 100 %, kept for the next start. In the program the whole window is zoomed (as View →
//   Zoom, Ctrl + and Ctrl −); in a browser the page is.
(function tutorialAndZoom() {
  const NOTES = '#main ul.hint, #main p.hint';
  const STEPS = [0.5, 0.6, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5];
  const api = window.api && window.api.zoom ? window.api.zoom : null;
  const getZ = () => (api ? api.get() : Number(document.documentElement.style.zoom) || 1);
  const setZ = (z) => {
    const v = Math.min(1.5, Math.max(0.5, Math.round(z * 100) / 100));
    if (api) api.set(v); else document.documentElement.style.zoom = v === 1 ? '' : String(v);
    try { localStorage.setItem('dmrZoom', String(v)); } catch (e) { /* not kept */ }
    const pct = document.getElementById('zmPct'); if (pct) pct.textContent = `${Math.round(v * 100)} %`;
  };
  const step = (dir) => {
    const z = getZ();
    const next = dir > 0 ? STEPS.find((s) => s > z + 0.001) : [...STEPS].reverse().find((s) => s < z - 0.001);
    setZ(next ?? z);
  };
  // Title of the notes: the report tab (number and name), else the page heading, else the menu entry.
  const where = () => {
    const sh = $('#main .sec-head');
    if (sh) { const no = $('.sec-no', sh); const h = $('h2', sh); return `${no ? `${no.textContent.trim()} ` : ''}${h ? h.textContent.trim() : ''}`.trim(); }
    const h1 = $('#main h1'); if (h1) return h1.textContent.trim();
    const nav = $('nav .nav.active'); return nav ? nav.textContent.replace(/^\S+\s*/, '').trim() : 'this page';
  };
  const open = () => {
    const els = $$(NOTES).filter((el) => el.textContent.trim());
    const body = els.length
      ? `<div class="tut-notes">${els.map((el) => { const c = el.cloneNode(true); c.classList.remove('hint'); c.classList.add('tut-block'); c.removeAttribute('style'); return c.outerHTML; }).join('')}</div>`
      : '<div class="empty">No tutorial notes for this page.</div>';
    openModal({ title: `Tutorial notes · ${where()}`, body, buttons: ['spacer', { label: 'Close', cls: 'primary' }] });
  };
  const bar = document.createElement('div');
  bar.className = 'tut-bar';
  bar.innerHTML = `<button type="button" class="btn sm" id="tutBtn" title="Notes on how this page works and how its figures are worked out">📘 Tutorial notes</button>
    <span class="zm"><button type="button" class="btn sm" id="zmOut" title="Zoom out (Ctrl −)">−</button><button type="button" class="btn sm" id="zmPct" title="Back to 100 % (Ctrl 0)">100 %</button><button type="button" class="btn sm" id="zmIn" title="Zoom in (Ctrl +)">+</button></span>`;
  document.body.appendChild(bar);
  $('#tutBtn', bar).onclick = open;
  $('#zmOut', bar).onclick = () => step(-1);
  $('#zmIn', bar).onclick = () => step(1);
  $('#zmPct', bar).onclick = () => setZ(1);
  // The menu zoom (View, Ctrl + / Ctrl −) changes the zoom too: the figure follows it.
  window.addEventListener('resize', () => { const p = document.getElementById('zmPct'); if (p) p.textContent = `${Math.round(getZ() * 100)} %`; });
  let saved = 1;
  try { saved = Number(localStorage.getItem('dmrZoom')) || 1; } catch (e) { saved = 1; }
  setZ(saved);
  // In a browser (no program menu): Ctrl + / Ctrl − / Ctrl 0 zoom the page.
  if (!api) document.addEventListener('keydown', (e) => {
    if (!e.ctrlKey) return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); step(1); } else if (e.key === '-') { e.preventDefault(); step(-1); } else if (e.key === '0') { e.preventDefault(); setZ(1); }
  });
}());
