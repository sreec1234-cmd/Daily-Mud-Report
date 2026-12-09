'use strict';
// Formatted text of the 17.0 User remarks: font, size, colour, bold, italic, underline, strikethrough, superscript /
// subscript, bullet and numbered lists, alignment and indent. The editor (a contenteditable box) gives HTML; sanitize
// keeps only that formatting (nothing else survives), and parse reads it into runs that the DMR writes into the Excel
// cell as rich text (lists as "• " / "1. ", indents as spaces, one alignment for the cell). Plain JS, used by the
// main process and the window.
//   run: { text, b, i, u, strike, va ('superscript' | 'subscript'), font, size (pt), color ('RRGGBB') }; a line break
//   is '\n' in the text; runs.align is 'left' | 'center' | 'right' | 'justify' | 'mixed' | null.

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
    if (name === 's' || name === 'strike' || name === 'del') s.strike = true;
    if (name === 'sup') s.va = 'superscript';
    if (name === 'sub') s.va = 'subscript';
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
        else if (k === 'text-decoration' || k === 'text-decoration-line') { s.u = /underline/.test(v); s.strike = /line-through/.test(v); }
        else if (k === 'color') { const c = color(v); if (c) s.color = c; }
        else if (k === 'font-family') { const f = family(v); if (f) s.font = f; }
        else if (k === 'font-size') { const z = size(v); if (z) s.size = z; }
        else if (k === 'vertical-align') s.va = v === 'super' ? 'superscript' : v === 'sub' ? 'subscript' : null;
      }
    }
    return s;
  }
  const RUN_KEYS = ['b', 'i', 'u', 'strike', 'va', 'font', 'size', 'color'];
  const same = (a, b) => RUN_KEYS.every((k) => (a[k] || null) === (b[k] || null));
  // Paragraph alignment of a block tag (text-align or align=); null when not set.
  const alignOf = (tag) => {
    const st = attr(tag, 'style') || '';
    const m = /text-align\s*:\s*(left|right|center|justify|start|end)/i.exec(st) || /^(left|right|center|justify)$/i.exec(attr(tag, 'align') || '');
    if (!m) return null;
    const v = m[1].toLowerCase();
    return v === 'start' ? 'left' : v === 'end' ? 'right' : v;
  };
  // Indent steps of a block tag: a blockquote, or a left margin / padding of about 40 px each.
  const indentOf = (name, tag) => {
    if (name === 'blockquote') return 1;
    const m = /(?:margin|padding)-left\s*:\s*(\d+(?:\.\d+)?)px/i.exec(attr(tag, 'style') || '');
    return m ? Math.max(0, Math.round(Number(m[1]) / 40)) : 0;
  };
  const INDENT = '    ';

  // HTML of the editor to runs (adjacent runs of the same style joined; no trailing line breaks). Lists become
  // "• " / "1. " at the start of their lines and indents leading spaces, as a cell of Excel can hold them; the
  // alignment of the paragraphs is given as runs.align when they all have the same one.
  function parse(html) {
    const runs = [];
    let text = '';
    const add = (t, st) => {
      text += t;
      const last = runs[runs.length - 1];
      if (last && same(last, st)) last.text += t;
      else runs.push({ text: t, b: !!st.b, i: !!st.i, u: !!st.u, strike: !!st.strike, va: st.va || null, font: st.font || null, size: st.size || null, color: st.color || null });
    };
    const stack = [{ name: '#root', st: {}, indent: 0, align: null }];
    const top = () => stack[stack.length - 1];
    const lists = []; // [{ ordered, n }]
    let bullet = null; // the "• " of a list item not written yet
    const aligns = new Set();
    let lineAlign = null;
    const atLineStart = () => !text || text.endsWith('\n');
    const push = (t, st) => {
      if (!t) return;
      if (t === '\n') { add(t, st); return; }
      if (atLineStart()) {
        aligns.add(lineAlign || top().align || 'left'); lineAlign = null;
        const ind = INDENT.repeat(top().indent);
        if (bullet !== null) { add(ind + bullet, {}); bullet = null; } else if (ind) add(ind, {});
        if (/^\s*$/.test(t)) return;
      }
      add(t, st);
    };
    const newLine = () => { if (text && !text.endsWith('\n')) add('\n', top().st); };
    const src = String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|title|head)\b[\s\S]*?<\/\1\s*>/gi, '');
    const re = /<\/?([a-z][a-z0-9]*)\b[^>]*>|[^<]+|</gi;
    let m;
    while ((m = re.exec(src))) {
      const tok = m[0];
      if (tok[0] !== '<' || tok === '<') { push(decode(tok === '<' ? '<' : tok.replace(/\r?\n/g, ' ')), top().st); continue; }
      const name = m[1].toLowerCase();
      const closing = tok[1] === '/';
      if (name === 'br') { if (bullet !== null) push(' ', top().st); push('\n', top().st); continue; }
      if (closing) {
        const at = stack.map((x) => x.name).lastIndexOf(name);
        if (at > 0) stack.length = at;
        if ((name === 'ul' || name === 'ol') && lists.length) lists.pop();
        if (BLOCK.has(name) || name === 'blockquote') newLine();
        continue;
      }
      const block = BLOCK.has(name) || name === 'blockquote';
      if (block) newLine();
      if (VOID.has(name) || /\/>$/.test(tok)) continue;
      const parent = top();
      let indent = parent.indent + (block ? indentOf(name, tok) : 0);
      // A list inside a list goes one step in; its items are at the list's step.
      if (name === 'ul' || name === 'ol') { if (lists.length) indent += 1; lists.push({ ordered: name === 'ol', n: 0 }); }
      if (name === 'li' && lists.length) {
        const L = lists[lists.length - 1]; L.n += 1;
        bullet = L.ordered ? `${L.n}. ` : '• ';
      }
      const al = block ? alignOf(tok) : null;
      if (al && atLineStart()) lineAlign = al;
      stack.push({ name, st: styleOf(name, tok, parent.st), indent, align: al || parent.align });
    }
    // No line breaks at the end.
    while (runs.length) {
      const last = runs[runs.length - 1];
      last.text = last.text.replace(/\n+$/, '');
      if (last.text) break;
      runs.pop();
    }
    runs.align = aligns.size === 1 ? [...aligns][0] : aligns.size ? 'mixed' : null;
    return runs;
  }

  const plain = (runs) => (runs || []).map((r) => r.text).join('');
  const isPlain = (runs) => (runs || []).every((r) => !r.b && !r.i && !r.u && !r.strike && !r.va && !r.font && !r.size && !r.color);

  // Runs to clean HTML for the editor and the preview.
  function toHtml(runs) {
    return (runs || []).map((r) => {
      const css = [r.b && 'font-weight:bold', r.i && 'font-style:italic', (r.u || r.strike) && `text-decoration:${[r.u && 'underline', r.strike && 'line-through'].filter(Boolean).join(' ')}`,
        r.va && `vertical-align:${r.va === 'superscript' ? 'super' : 'sub'}`, r.font && `font-family:'${r.font}'`,
        r.size && `font-size:${r.size}pt`, r.color && `color:#${r.color}`].filter(Boolean).join(';');
      const body = esc(r.text).replace(/\n/g, '<br>');
      return css ? `<span style="${css}">${body}</span>` : body;
    }).join('');
  }
  // Plain text to runs (one run).
  const fromText = (t) => (t ? [{ text: String(t).replace(/\r\n/g, '\n'), b: false, i: false, u: false, strike: false, va: null, font: null, size: null, color: null }] : []);

  // The editor's HTML kept with its structure but only what the toolbar makes: paragraphs (div, p) with their
  // alignment and indent, lists, line breaks, and spans / b / i / u / s / sub / sup with font, size, colour,
  // weight, style and decoration. Anything else (scripts, links, images, other attributes) is dropped.
  const KEEP = new Set(['div', 'p', 'br', 'ul', 'ol', 'li', 'blockquote', 'span', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'sub', 'sup', 'font']);
  function cssOf(name, tag) {
    const out = [];
    const st = styleOf(name === 'font' ? 'font' : 'span', tag, {});
    if (name === 'font' || name === 'span') {
      if (st.b) out.push('font-weight:bold'); if (st.i) out.push('font-style:italic');
      if (st.u || st.strike) out.push(`text-decoration:${[st.u && 'underline', st.strike && 'line-through'].filter(Boolean).join(' ')}`);
      if (st.va) out.push(`vertical-align:${st.va === 'superscript' ? 'super' : 'sub'}`);
      if (st.font) out.push(`font-family:'${st.font}'`); if (st.size) out.push(`font-size:${st.size}pt`); if (st.color) out.push(`color:#${st.color}`);
    }
    if (['div', 'p', 'li', 'blockquote', 'ul', 'ol'].includes(name)) {
      const al = alignOf(tag); if (al) out.push(`text-align:${al}`);
      const ind = name === 'blockquote' ? 0 : indentOf(name, tag); if (ind) out.push(`margin-left:${ind * 40}px`);
      if (name === 'blockquote') out.push('margin:0 0 0 40px', 'border:none', 'padding:0');
    }
    return out.join(';');
  }
  function sanitize(html) {
    const src = String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|title|head)\b[\s\S]*?<\/\1\s*>/gi, '');
    const re = /<\/?([a-z][a-z0-9]*)\b[^>]*>|[^<]+|</gi;
    const out = []; const open = [];
    let m;
    while ((m = re.exec(src))) {
      const tok = m[0];
      if (tok[0] !== '<' || tok === '<') { out.push(esc(decode(tok === '<' ? '<' : tok))); continue; }
      const name = m[1].toLowerCase();
      if (!KEEP.has(name)) continue;
      if (name === 'br') { out.push('<br>'); continue; }
      const t = name === 'font' ? 'span' : name === 'strike' || name === 'del' ? 's' : name === 'strong' ? 'b' : name === 'em' ? 'i' : name;
      if (tok[1] === '/') {
        const at = open.lastIndexOf(t);
        if (at < 0) continue;
        while (open.length > at) out.push(`</${open.pop()}>`);
        continue;
      }
      if (/\/>$/.test(tok)) continue;
      const css = cssOf(name, tok);
      out.push(`<${t}${css ? ` style="${esc(css)}"` : ''}>`); open.push(t);
    }
    while (open.length) out.push(`</${open.pop()}>`);
    return out.join('');
  }
  // Whether the HTML has formatting worth keeping (else the plain text is enough).
  const formatted = (html) => { const r = parse(html); return r.length > 0 && (!isPlain(r) || /<(ul|ol|blockquote)\b|text-align|margin-left/.test(sanitize(html))); };
  // Clean HTML of what the editor gave (null when empty).
  const clean = (html) => (parse(html).length ? sanitize(html) : null);

  return { FONTS, SIZES, parse, plain, isPlain, toHtml, fromText, clean, sanitize, formatted, color, size };
}));
