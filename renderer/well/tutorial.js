'use strict';
/* global openModal, esc, $, $$ */
// Tutorial notes and zoom (build 73), on every page: a small floating bar, at the bottom right until it is moved.
// - The bar is dragged anywhere in the window (by the ⠿ grip or any part of it) and stays there for the next start;
//   double-click the grip to put it back. On the grip, the arrow keys move it too.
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
    if (!api) window.dispatchEvent(new Event('resize'));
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
  bar.innerHTML = `<span class="tut-grip" id="tutGrip" tabindex="0" role="button" aria-label="Move this bar" title="Drag to move this bar anywhere. Double-click to put it back.">⠿</span><button type="button" class="btn sm" id="tutBtn" title="Notes on how this page works and how its figures are worked out">📘 Tutorial notes</button>
    <span class="zm"><button type="button" class="btn sm" id="zmOut" title="Zoom out (Ctrl −)">−</button><button type="button" class="btn sm" id="zmPct" title="Back to 100 % (Ctrl 0)">100 %</button><button type="button" class="btn sm" id="zmIn" title="Zoom in (Ctrl +)">+</button></span>`;
  document.body.appendChild(bar);
  $('#tutBtn', bar).onclick = open;
  $('#zmOut', bar).onclick = () => step(-1);
  $('#zmIn', bar).onclick = () => step(1);
  $('#zmPct', bar).onclick = () => setZ(1);
  // Position: kept as a share of the free width and height, so the bar stays in the window (and at its edge) when the
  // window size or the zoom changes. null = the usual place (bottom right).
  let pos = null;
  try { const p = JSON.parse(localStorage.getItem('dmrTutBar') || 'null'); if (p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) pos = { x: p.x, y: p.y }; } catch (e) { pos = null; }
  const free = () => { const r = bar.getBoundingClientRect(); return { w: Math.max(1, window.innerWidth - r.width), h: Math.max(1, window.innerHeight - r.height) }; };
  // In a browser the page zoom (CSS) also scales left and top.
  const place = () => {
    if (!pos) { for (const k of ['left', 'top', 'right', 'bottom']) bar.style[k] = ''; return; }
    const f = free(); const z = api ? 1 : getZ();
    bar.style.right = 'auto'; bar.style.bottom = 'auto';
    bar.style.left = `${pos.x * f.w / z}px`; bar.style.top = `${pos.y * f.h / z}px`;
  };
  const keep = () => { try { if (pos) localStorage.setItem('dmrTutBar', JSON.stringify(pos)); else localStorage.removeItem('dmrTutBar'); } catch (e) { /* not kept */ } };
  const moveTo = (x, y) => { const f = free(); const in01 = (v) => Math.min(1, Math.max(0, v)); pos = { x: in01(x / f.w), y: in01(y / f.h) }; place(); };
  let drag = null; let dragged = false;
  bar.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const r = bar.getBoundingClientRect();
    drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, x: e.clientX, y: e.clientY }; dragged = false;
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    // A press that hardly moves is a click on a button.
    if (!dragged) { if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return; dragged = true; bar.classList.add('moving'); try { bar.setPointerCapture(drag.id); } catch (err) { /* released */ } }
    moveTo(e.clientX - drag.dx, e.clientY - drag.dy);
  });
  const drop = (e) => { if (!drag || e.pointerId !== drag.id) return; drag = null; bar.classList.remove('moving'); if (dragged) { keep(); setTimeout(() => { dragged = false; }, 0); } };
  window.addEventListener('pointerup', drop); window.addEventListener('pointercancel', drop);
  // The click that ends a drag does not press the button under it.
  bar.addEventListener('click', (e) => { if (dragged) { e.preventDefault(); e.stopPropagation(); } }, true);
  const grip = $('#tutGrip', bar);
  grip.ondblclick = () => { pos = null; place(); keep(); };
  grip.onkeydown = (e) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d) return;
    e.preventDefault(); const r = bar.getBoundingClientRect(); moveTo(r.left + d[0] * 20, r.top + d[1] * 20); keep();
  };
  window.addEventListener('resize', place);
  // The menu zoom (View, Ctrl + / Ctrl −) changes the zoom too: the figure follows it.
  window.addEventListener('resize', () => { const p = document.getElementById('zmPct'); if (p) p.textContent = `${Math.round(getZ() * 100)} %`; });
  let saved = 1;
  try { saved = Number(localStorage.getItem('dmrZoom')) || 1; } catch (e) { saved = 1; }
  setZ(saved);
  place();
  // In a browser (no program menu): Ctrl + / Ctrl − / Ctrl 0 zoom the page.
  if (!api) document.addEventListener('keydown', (e) => {
    if (!e.ctrlKey) return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); step(1); } else if (e.key === '-') { e.preventDefault(); step(-1); } else if (e.key === '0') { e.preventDefault(); setZ(1); }
  });
}());
