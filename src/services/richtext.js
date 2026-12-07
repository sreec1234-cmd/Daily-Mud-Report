'use strict';
// Formatted text of the 17.0 User remarks: font, size, colour, bold, italic and underline, as runs of text.
// The editor (a contenteditable box) gives HTML; it is read here into runs and written back as clean HTML (only
// spans with those styles and line breaks: nothing else survives), and the DMR writes the runs into the Excel cell as
// rich text. Plain JS, used by the main process and the window.
//   run: { text, b, i, u, font, size (pt), color ('RRGGBB') }; a line break is '\n' in the text.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RichText = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  const FONTS = ['Arial', 'Calibri', 'Cambria', 'Courier New', 'Georgia', 'Tahoma', 'Times New Roman', 'Verdana'];
  const SIZES = [7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24];
  const HTML_SIZE = { 1: 8, 2: 10, 3: 12, 4: 14, 5: 18, 6: 24, 7: 36 }; // <font size="n">
  const BLOCK = new Set(['div', 'p', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'blockquote', 'pre']);
  const VOID = new Set(['br', 'img', 'hr', 'input', 'meta', 'link', 'wbr']);
  const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

  const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
    return Object.prototype.hasOwnProperty.call(NAMED, e.toLowerCase()) ? NAMED[e.toLowerCase()] : m;
  });
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // Colour as RRGGBB from "#abc", "#aabbcc", "rgb(r, g, b)"; null otherwise.
  function color(v) {
    const s = String(v || '').trim().toLowerCase();
    let m = /^#([0-9a-f]{3})$/.exec(s);
    if (m) return m[1].split('').map((c) => c + c).join('').toUpperCase();
    m = /^#([0-9a-f]{6})$/.exec(s);
    if (m) return m[1].toUpperCase();
    m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(s);
    if (m) return [m[1], m[2], m[3]].map((x) => Math.max(0, Math.min(255, Number(x))).toString(16).padStart(2, '0')).join('').toUpperCase();
    return null;
  }
  // Font size in pt from "10pt", "13.333px", "small"…; null otherwise.
  function size(v) {
    const s = String(v || '').trim().toLowerCase();
    const m = /^(\d+(?:\.\d+)?)(pt|px)?$/.exec(s);
    if (!m) return null;
    const n = m[2] === 'px' ? Number(m[1]) * 0.75 : Number(m[1]);
    return n >= 4 && n <= 96 ? Math.round(n * 2) / 2 : null;
  }
  const family = (v) => {
    const f = String(v || '').split(',')[0].trim().replace(/^["']|["']$/g, '');
    return /^[\w .-]{1,40}$/.test(f) ? f : null;
  };
  const attr = (tag, k) => { const m = new RegExp(`\\b${k}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag); return m ? decode(m[2] ?? m[3] ?? m[4] ?? '') : null; };

  // The style a tag gives on top of the style around it.
  function styleOf(name, tag, base) {
    const s = { ...base };
    if (name === 'b' || name === 'strong') s.b = true;
    if (name === 'i' || name === 'em') s.i = true;
    if (name === 'u' || name === 'ins') s.u = true;
    if (name === 'font') {
      const f = family(attr(tag, 'face')); if (f) s.font = f;
      const c = color(attr(tag, 'color')); if (c) s.color = c;
      const z = HTML_SIZE[Number(attr(tag, 'size'))]; if (z) s.size = z;
    }
    const st = attr(tag, 'style');
    if (st) {
      for (const decl of st.split(';')) {
        const i = decl.indexOf(':'); if (i < 0) continue;
        const k = decl.slice(0, i).trim().toLowerCase(); const v = decl.slice(i + 1).trim();
        if (k === 'font-weight') s.b = /bold|^[6-9]00$/.test(v);
        else if (k === 'font-style') s.i = /italic|oblique/.test(v);
        else if (k === 'text-decoration' || k === 'text-decoration-line') s.u = /underline/.test(v);
        else if (k === 'color') { const c = color(v); if (c) s.color = c; }
        else if (k === 'font-family') { const f = family(v); if (f) s.font = f; }
        else if (k === 'font-size') { const z = size(v); if (z) s.size = z; }
      }
    }
    return s;
  }

  const same = (a, b) => ['b', 'i', 'u', 'font', 'size', 'color'].every((k) => (a[k] || null) === (b[k] || null));

  // HTML of the editor to runs (adjacent runs of the same style joined; no trailing line breaks).
  function parse(html) {
    const runs = [];
    let text = '';
    const push = (t, st) => {
      if (!t) return;
      text += t;
      const last = runs[runs.length - 1];
      if (last && same(last, st)) last.text += t;
      else runs.push({ text: t, b: !!st.b, i: !!st.i, u: !!st.u, font: st.font || null, size: st.size || null, color: st.color || null });
    };
    const stack = [{ name: '#root', st: {} }];
    const cur = () => stack[stack.length - 1].st;
    const src = String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|title|head)\b[\s\S]*?<\/\1\s*>/gi, '');
    const re = /<\/?([a-z][a-z0-9]*)\b[^>]*>|[^<]+|</gi;
    let m;
    while ((m = re.exec(src))) {
      const tok = m[0];
      if (tok[0] !== '<' || tok === '<') { push(decode(tok === '<' ? '<' : tok.replace(/\r?\n/g, ' ')), cur()); continue; }
      const name = m[1].toLowerCase();
      const closing = tok[1] === '/';
      if (name === 'br') { push('\n', cur()); continue; }
      if (closing) {
        const at = stack.map((x) => x.name).lastIndexOf(name);
        if (at > 0) stack.length = at;
        continue;
      }
      if (BLOCK.has(name) && text && !text.endsWith('\n')) push('\n', cur());
      if (VOID.has(name) || /\/>$/.test(tok)) continue;
      stack.push({ name, st: styleOf(name, tok, cur()) });
    }
    // No line breaks at the end.
    while (runs.length) {
      const last = runs[runs.length - 1];
      last.text = last.text.replace(/\n+$/, '');
      if (last.text) break;
      runs.pop();
    }
    return runs;
  }

  const plain = (runs) => (runs || []).map((r) => r.text).join('');
  const isPlain = (runs) => (runs || []).every((r) => !r.b && !r.i && !r.u && !r.font && !r.size && !r.color);

  // Runs to clean HTML for the editor and the preview.
  function toHtml(runs) {
    return (runs || []).map((r) => {
      const css = [r.b && 'font-weight:bold', r.i && 'font-style:italic', r.u && 'text-decoration:underline', r.font && `font-family:'${r.font}'`,
        r.size && `font-size:${r.size}pt`, r.color && `color:#${r.color}`].filter(Boolean).join(';');
      const body = esc(r.text).replace(/\n/g, '<br>');
      return css ? `<span style="${css}">${body}</span>` : body;
    }).join('');
  }
  // Plain text to runs (one run).
  const fromText = (t) => (t ? [{ text: String(t).replace(/\r\n/g, '\n'), b: false, i: false, u: false, font: null, size: null, color: null }] : []);
  // Clean HTML of what the editor gave (null when empty).
  const clean = (html) => { const r = parse(html); return r.length ? toHtml(r) : null; };

  return { FONTS, SIZES, parse, plain, isPlain, toHtml, fromText, clean, color, size };
}));
