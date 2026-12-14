'use strict';
/* global $, $$ */
// Spell check on / off (build 77), kept for the next start (on until switched off). Checked: the remarks boxes of 17.0,
// every multi-line text box, and the one-line fields for remarks, notes, comments, reasons and geological descriptions.
// Names, codes, numbers and searches are not. The underlines and the right-click menu come from src/spell.js.
const Spell = (function spell() {
  const api = window.api && window.api.spell ? window.api.spell : null;
  const FREE = /(^|[._])(remarks?|notes?|comments?|reason|ureason)$/i;
  let on = true;
  try { on = localStorage.getItem('dmrSpell') !== 'off'; } catch (e) { on = true; }
  const isText = (el) => {
    if (el.matches('.rt-box, textarea')) return true;
    if (el.tagName !== 'INPUT' || el.type !== 'text') return false;
    const d = el.dataset;
    return 'ureason' in d || [d.k, d.f, d.wk, d.cvh].some((v) => v && FREE.test(v)) || (d.k === 'description' && !!el.closest('#gridWrap'));
  };
  const mark = (el) => { if (el && el.matches && el.matches('input, textarea, [contenteditable]')) el.spellcheck = on && isText(el); };
  const paint = () => $$('[data-spell]').forEach((b) => {
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    b.title = on ? 'Spell check is on: right-click an underlined word for suggestions. Click to switch it off.' : 'Spell check is off. Click to switch it on.';
  });
  // Points of the box to click so that its text is checked: both ends of the first line seen, then where the cursor was.
  const pointsIn = (box) => {
    if (!box) return null;
    const b = box.getBoundingClientRect(); const s = window.getSelection(); const y = Math.max(b.top, 0) + 14;
    const pts = [{ x: b.left + 12, y }, { x: b.right - 12, y }];
    if (s.rangeCount && box.contains(s.anchorNode)) { const r = s.getRangeAt(0).getBoundingClientRect(); if (r.height) pts.push({ x: r.right, y: r.top + r.height / 2 }); }
    return pts.filter((p) => { const el = document.elementFromPoint(p.x, p.y); return el && box.contains(el); });
  };
  const set = (v, box) => {
    on = !!v;
    try { localStorage.setItem('dmrSpell', on ? 'on' : 'off'); } catch (e) { /* not kept */ }
    $$('textarea, .rt-box[contenteditable], input[spellcheck]').forEach(mark);
    paint();
    return api ? api.set(on, on ? pointsIn(box) : null) : null;
  };
  document.addEventListener('focusin', (e) => mark(e.target), true);
  if (api) { api.set(on, null); api.onToggle(() => set(!on, document.activeElement && document.activeElement.closest('.rt-box'))); }
  return { isOn: () => on, set, paint, isText };
}());
