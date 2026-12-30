'use strict';
// Fills cells of an existing .xlsx workbook without touching anything else in it: styles, merged cells, column
// widths, pictures, print settings and named ranges stay exactly as in the template. The workbook is opened as a
// zip, the sheet XML is edited cell by cell and the zip is written again. No dependencies (Node zlib only).
const zlib = require('zlib');

// ---------- zip ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// Entries in their order in the file: [{ name, data (Buffer) }].
function readZip(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not an Excel workbook (no zip directory found).');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Damaged workbook (zip directory).');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28); const xlen = buf.readUInt16LE(p + 30); const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    const lnlen = buf.readUInt16LE(local + 26); const lxlen = buf.readUInt16LE(local + 28);
    const start = local + 30 + lnlen + lxlen;
    const raw = buf.subarray(start, start + csize);
    const data = method === 0 ? Buffer.from(raw) : method === 8 ? zlib.inflateRawSync(raw) : null;
    if (!data) throw new Error(`Workbook part ${name} uses an unsupported compression.`);
    out.push({ name, data });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

function writeZip(entries) {
  const locals = []; const central = []; let offset = 0;
  // A fixed time stamp (1 Jan 2024): the file only changes when its content does.
  const time = 0; const date = ((2024 - 1980) << 9) | (1 << 5) | 1;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, 'utf8');
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(time, 12); ch.writeUInt16LE(date, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// ---------- cells ----------
const colNum = (c) => [...c].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0);
const splitRef = (ref) => { const m = /^([A-Z]+)(\d+)$/.exec(ref); if (!m) throw new Error(`Bad cell reference ${ref}`); return { col: m[1], row: Number(m[2]) }; };
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  // Characters XML 1.0 does not allow (control characters other than tab, line feed and carriage return).
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const unEsc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function sharedStrings(xml) {
  if (!xml) return [];
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unEsc([...m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join('')));
}

// One sheet: the XML split into its rows so cells can be found and replaced quickly.
class Sheet {
  constructor(xml) {
    const a = xml.indexOf('<sheetData'); const close = xml.indexOf('</sheetData>');
    if (a < 0) throw new Error('Sheet without data.');
    const openEnd = xml.indexOf('>', a) + 1;
    this.head = xml.slice(0, openEnd);
    this.tail = close < 0 ? xml.slice(openEnd).replace(/^\s*$/, '') : xml.slice(close);
    if (close < 0) { this.head = xml.slice(0, a) + '<sheetData>'; this.tail = '</sheetData>' + xml.slice(openEnd); }
    const body = close < 0 ? '' : xml.slice(openEnd, close);
    this.rows = new Map();
    for (const m of body.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const r = Number((m[1].match(/\br="(\d+)"/) || [])[1]);
      const cells = new Map();
      for (const c of (m[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = (c[1].match(/\br="([A-Z]+\d+)"/) || [])[1];
        if (ref) cells.set(ref, { attrs: c[1], body: c[2] || '' });
      }
      this.rows.set(r, { attrs: m[1], cells });
    }
  }

  cell(ref) { const { row } = splitRef(ref); const r = this.rows.get(row); return r ? r.cells.get(ref) || null : null; }
  style(ref) { const c = this.cell(ref); return c ? (c.attrs.match(/\bs="(\d+)"/) || [])[1] || null : null; }

  // Text of a cell (shared strings resolved).
  text(ref, sst) {
    const c = this.cell(ref);
    if (!c) return null;
    const t = (c.attrs.match(/\bt="(\w+)"/) || [])[1];
    if (t === 'inlineStr') return unEsc([...c.body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
    const v = (c.body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
    if (v === undefined) return null;
    return t === 's' ? sst[Number(v)] : unEsc(v);
  }

  // value: null/undefined/'' → empty (keeps the cell's style), number → number, anything else → text.
  set(ref, value) {
    const { col, row } = splitRef(ref);
    if (!this.rows.has(row)) this.rows.set(row, { attrs: ` r="${row}"`, cells: new Map() });
    const r = this.rows.get(row);
    const old = r.cells.get(ref);
    const s = old ? (old.attrs.match(/\bs="(\d+)"/) || [])[1] : null;
    const sAttr = s ? ` s="${s}"` : '';
    let cell;
    if (value === null || value === undefined || value === '') cell = { attrs: ` r="${ref}"${sAttr}`, body: '' };
    else if (typeof value === 'number' && Number.isFinite(value)) cell = { attrs: ` r="${ref}"${sAttr}`, body: `<v>${value}</v>` };
    else cell = { attrs: ` r="${ref}"${sAttr} t="inlineStr"`, body: `<is><t xml:space="preserve">${xmlEsc(value)}</t></is>` };
    r.cells.set(ref, cell);
    if (!old) r.cells = new Map([...r.cells.entries()].sort((a, b) => colNum(splitRef(a[0]).col) - colNum(splitRef(b[0]).col)));
    void col;
  }

  // A formula with the value it gives now (shown until Excel recalculates, and by the in-app preview).
  setFormula(ref, formula, value) {
    this.set(ref, value);
    const c = this.cell(ref);
    const f = `<f>${xmlEsc(String(formula).replace(/^=/, ''))}</f>`;
    if (typeof value === 'number' && Number.isFinite(value)) c.body = f + c.body;
    else { c.attrs = c.attrs.replace(/\s+t="\w+"/, '') + ' t="str"'; c.body = `${f}<v>${xmlEsc(value ?? '')}</v>`; }
  }

  // Rich text: runs [{ text, b, i, u, strike, va, font, size, color }] over the cell's own font (base: { name, sz, color }).
  setRich(ref, runs, base = {}) {
    const plainText = (runs || []).map((r) => r.text).join('');
    this.set(ref, plainText);
    if (!plainText) return;
    const c = this.cell(ref);
    const rPr = (r) => {
      const name = r.font || base.name; const sz = r.size || base.sz; const col = r.color ? `FF${r.color}` : base.color;
      return `<rPr>${name ? `<rFont val="${xmlEsc(name)}"/>` : ''}${r.b || base.b ? '<b/>' : ''}${r.i || base.i ? '<i/>' : ''}${r.strike ? '<strike/>' : ''}${col ? `<color rgb="${col}"/>` : ''}${sz ? `<sz val="${sz}"/>` : ''}${r.u ? '<u/>' : ''}${r.va === 'superscript' || r.va === 'subscript' ? `<vertAlign val="${r.va}"/>` : ''}</rPr>`;
    };
    c.body = `<is>${runs.filter((r) => r.text).map((r) => `<r>${rPr(r)}<t xml:space="preserve">${xmlEsc(r.text)}</t></r>`).join('')}</is>`;
  }

  // Give a cell another style index (the cell must exist).
  setStyle(ref, s) {
    const c = this.cell(ref);
    if (!c || s === null || s === undefined) return;
    c.attrs = /\bs="\d+"/.test(c.attrs) ? c.attrs.replace(/\bs="\d+"/, `s="${s}"`) : c.attrs.replace(/(\br="[A-Z]+\d+")/, `$1 s="${s}"`);
  }

  toXml() {
    const rows = [...this.rows.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => {
      // The row's "spans" hint may no longer cover a new cell: Excel recomputes it when it is left out.
      const attrs = r.attrs.replace(/\sspans="[^"]*"/, '');
      if (!r.cells.size) return `<row${attrs}/>`;
      return `<row${attrs}>${[...r.cells.values()].map((c) => (c.body ? `<c${c.attrs}>${c.body}</c>` : `<c${c.attrs}/>`)).join('')}</row>`;
    }).join('');
    return this.head + rows + this.tail;
  }
}

// A workbook opened from bytes. sheet(name) gives a Sheet by its tab name.
class Workbook {
  constructor(bytes) {
    this.entries = readZip(bytes);
    const get = (n) => { const e = this.entries.find((x) => x.name === n); return e ? e.data.toString('utf8') : null; };
    this.sst = sharedStrings(get('xl/sharedStrings.xml'));
    const wb = get('xl/workbook.xml');
    const rels = get('xl/_rels/workbook.xml.rels') || '';
    const target = Object.fromEntries([...rels.matchAll(/<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"/g)].map((m) => [m[1], m[2]]));
    for (const m of rels.matchAll(/<Relationship\b[^>]*\bTarget="([^"]+)"[^>]*\bId="([^"]+)"/g)) target[m[2]] = m[1];
    this.sheetFiles = {};
    for (const m of wb.matchAll(/<sheet\b[^>]*\bname="([^"]+)"[^>]*\br:id="([^"]+)"/g)) {
      const t = target[m[2]];
      if (t) this.sheetFiles[unEsc(m[1])] = t.startsWith('/') ? t.slice(1) : `xl/${t.replace(/^\.\//, '')}`;
    }
    this.sheets = {};
  }

  sheet(name) {
    if (!this.sheets[name]) {
      const file = this.sheetFiles[name];
      const e = file && this.entries.find((x) => x.name === file);
      if (!e) throw new Error(`The template has no sheet "${name}".`);
      this.sheets[name] = new Sheet(e.data.toString('utf8'));
    }
    return this.sheets[name];
  }

  // A copy of cell style s with its font in another colour (and bold): the index of the new style. Used to mark values.
  styleVariant(s, { color = 'FFC00000', bold = true } = {}) {
    const key = `${s}|${color}|${bold}`;
    this._variants = this._variants || new Map();
    if (this._variants.has(key)) return this._variants.get(key);
    let out = null;
    this.edit('xl/styles.xml', (x) => {
      const fontsM = /<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(x);
      const xfsM = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(x);
      if (!fontsM || !xfsM) return x;
      const fonts = fontsM[1].match(/<font\b[^>]*\/>|<font\b[^>]*>[\s\S]*?<\/font>/g) || [];
      const xfs = xfsM[1].match(/<xf\b[^>]*\/>|<xf\b[^>]*>[\s\S]*?<\/xf>/g) || [];
      const xf = xfs[Number(s) || 0];
      if (!xf) return x;
      const fontId = Number((xf.match(/\bfontId="(\d+)"/) || [])[1] || 0);
      let font = (fonts[fontId] || '<font><sz val="11"/><name val="Arial"/></font>').replace(/<font\b[^>]*\/>/, '<font></font>');
      font = font.replace(/<color\b[^>]*\/>/g, '').replace(/<b\/>/g, '').replace(/<font\b([^>]*)>/, `<font$1>${bold ? '<b/>' : ''}`).replace(/<\/font>$/, '')
        .replace(/(<sz\b[^>]*\/>)/, `$1<color rgb="${color}"/>`);
      if (!/<color /.test(font)) font += `<color rgb="${color}"/>`;
      font += '</font>';
      const newFontId = fonts.length;
      const newXf = xf.replace(/\bfontId="\d+"/, `fontId="${newFontId}"`).replace(/<xf\b(?![^>]*applyFont)/, '<xf applyFont="1"');
      out = xfs.length;
      return x
        .replace(fontsM[0], fontsM[0].replace(/<fonts\b[^>]*>/, (t) => t.replace(/count="\d+"/, `count="${fonts.length + 1}"`)).replace('</fonts>', `${font}</fonts>`))
        .replace(xfsM[0], xfsM[0].replace(/<cellXfs\b[^>]*>/, (t) => t.replace(/count="\d+"/, `count="${xfs.length + 1}"`)).replace('</cellXfs>', `${newXf}</cellXfs>`));
    });
    this._variants.set(key, out);
    return out;
  }

  // A copy of cell style s with another horizontal alignment (left, center, right, justify); the other alignment
  // settings (vertical, wrap) are kept. The index of the new style.
  alignVariant(s, horizontal) {
    const key = `a|${s}|${horizontal}`;
    this._variants = this._variants || new Map();
    if (this._variants.has(key)) return this._variants.get(key);
    let out = s;
    this.edit('xl/styles.xml', (x) => {
      const xfsM = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(x);
      if (!xfsM) return x;
      const xfs = xfsM[1].match(/<xf\b[^>]*\/>|<xf\b[^>]*>[\s\S]*?<\/xf>/g) || [];
      let xf = xfs[Number(s) || 0];
      if (!xf) return x;
      if (/<alignment\b/.test(xf)) {
        xf = xf.replace(/<alignment\b[^>]*?\/?>/, (a) => {
          const body = a.replace(/\s+horizontal="[^"]*"/, '').replace(/^<alignment/, `<alignment horizontal="${horizontal}"`);
          return body;
        });
      } else {
        xf = xf.replace(/\/>$/, `><alignment horizontal="${horizontal}"/></xf>`);
        if (!/<alignment\b/.test(xf)) xf = xf.replace(/<xf\b([^>]*)>/, `<xf$1><alignment horizontal="${horizontal}"/>`);
      }
      if (!/applyAlignment=/.test(xf)) xf = xf.replace(/^<xf\b/, '<xf applyAlignment="1"');
      out = xfs.length;
      return x.replace(xfsM[0], xfsM[0].replace(/<cellXfs\b[^>]*>/, (t) => t.replace(/count="\d+"/, `count="${xfs.length + 1}"`)).replace('</cellXfs>', `${xf}</cellXfs>`));
    });
    this._variants.set(key, out);
    return out;
  }

  // A copy of cell style s with another number format (shrink: also shrunk to fit the cell): the index of the new style.
  numFmtVariant(s, code, shrink = false) {
    const key = `n|${s}|${code}|${shrink}`;
    this._variants = this._variants || new Map();
    if (this._variants.has(key)) return this._variants.get(key);
    let out = s;
    this.edit('xl/styles.xml', (x) => {
      const xfsM = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(x);
      const xfs = xfsM ? xfsM[1].match(/<xf\b[^>]*\/>|<xf\b[^>]*>[\s\S]*?<\/xf>/g) || [] : [];
      let xf = xfs[Number(s) || 0];
      if (!xf) return x;
      const id = Math.max(200, ...[...x.matchAll(/<numFmt\b[^>]*\bnumFmtId="(\d+)"/g)].map((m) => Number(m[1]) + 1));
      const el = `<numFmt numFmtId="${id}" formatCode="${xmlEsc(code).replace(/"/g, '&quot;')}"/>`;
      xf = xf.replace(/\bnumFmtId="\d+"/, `numFmtId="${id}"`);
      if (shrink) xf = xf.replace(/<alignment\b(?![^>]*shrinkToFit)/, '<alignment shrinkToFit="1"');
      if (!/applyNumberFormat=/.test(xf)) xf = xf.replace(/^<xf\b/, '<xf applyNumberFormat="1"');
      out = xfs.length;
      const y = x.replace(xfsM[0], () => xfsM[0].replace(/<cellXfs\b[^>]*>/, (t) => t.replace(/count="\d+"/, `count="${xfs.length + 1}"`)).replace('</cellXfs>', () => `${xf}</cellXfs>`));
      if (!/<numFmts\b/.test(y)) return y.replace(/(<styleSheet\b[^>]*>)/, (m) => `${m}<numFmts count="1">${el}</numFmts>`);
      const n = (y.match(/<numFmt\b/g) || []).length;
      return y.replace(/<numFmts\b[^>]*>/, `<numFmts count="${n + 1}">`).replace('</numFmts>', () => `${el}</numFmts>`);
    });
    this._variants.set(key, out);
    return out;
  }

  // The font of cell style s: { name, sz, color ('AARRGGBB' or null), b, i }.
  fontOf(s) {
    const e = this.entries.find((x) => x.name === 'xl/styles.xml');
    if (!e) return {};
    const x = e.data.toString('utf8');
    const fonts = ((/<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(x) || [])[1] || '').match(/<font\b[^>]*\/>|<font\b[^>]*>[\s\S]*?<\/font>/g) || [];
    const xfs = ((/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(x) || [])[1] || '').match(/<xf\b[^>]*\/>|<xf\b[^>]*>[\s\S]*?<\/xf>/g) || [];
    const xf = xfs[Number(s) || 0] || '';
    const font = fonts[Number((xf.match(/\bfontId="(\d+)"/) || [])[1] || 0)] || '';
    return {
      name: (font.match(/<name val="([^"]*)"/) || [])[1] || null, sz: Number((font.match(/<sz val="([\d.]+)"/) || [])[1]) || null,
      color: (font.match(/<color rgb="([0-9A-Fa-f]{8})"/) || [])[1] || null, b: /<b\/>/.test(font), i: /<i\/>/.test(font),
    };
  }

  // Replace a part's text (for example the workbook XML) through a function.
  edit(name, fn) {
    const e = this.entries.find((x) => x.name === name);
    if (e) e.data = Buffer.from(fn(e.data.toString('utf8')), 'utf8');
  }

  // Build 82: a copy of sheet srcName of another workbook (same styles.xml, inline strings: the DMR templates) put into
  // this one as newName, after the sheet `after`, with its drawing (logos), pictures, printer settings and print area.
  // before: put it in front of that sheet instead (it becomes the selected sheet when it is first).
  addSheetFrom(other, srcName, newName, { after = null, before = null } = {}) {
    const srcFile = other.sheetFiles[srcName];
    if (!srcFile) throw new Error(`The other workbook has no sheet "${srcName}".`);
    const oget = (n) => { const e = other.entries.find((x) => x.name === n); return e ? e.data : null; };
    const has = (n) => this.entries.some((x) => x.name === n);
    const putE = (n, data) => { const e = this.entries.find((x) => x.name === n); const d = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8'); if (e) e.data = d; else this.entries.push({ name: n, data: d }); };
    const free = (dir, base, ext) => { let k = 1; while (has(`${dir}/${base}${k}.${ext}`)) k += 1; return `${dir}/${base}${k}.${ext}`; };
    const dirOf = (n) => n.replace(/[^/]+$/, '');
    const relsOf = (n) => n.replace(/([^/]+)$/, '_rels/$1.rels');
    const resolveT = (from, t) => { const parts = (dirOf(from) + t).split('/'); const out = []; for (const p of parts) { if (p === '..') out.pop(); else if (p !== '.' && p !== '') out.push(p); } return out.join('/'); };
    const relT = (from, to) => { const a = dirOf(from).split('/').filter(Boolean); const b = to.split('/'); let i = 0; while (i < a.length && a[i] === b[i]) i += 1; return `${'../'.repeat(a.length - i)}${b.slice(i).join('/')}`; };
    let xml = other.sheets[srcName] ? other.sheets[srcName].toXml() : oget(srcFile).toString('utf8');
    xml = xml.replace(/\s+tabSelected="1"/g, '');
    const file = free('xl/worksheets', 'sheet', 'xml');
    const overrides = [`<Override PartName="/${file}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`];
    // The parts the sheet points to (drawing, printer settings), copied under new names; a drawing takes its pictures.
    const srels = oget(relsOf(srcFile));
    if (srels) {
      let rels = srels.toString('utf8');
      rels = rels.replace(/Target="([^"]+)"/g, (all, t) => {
        if (/^https?:/i.test(t)) return all;
        const src = resolveT(srcFile, t);
        const data = oget(src);
        if (!data) return all;
        const m = /^(.*\/)([A-Za-z]+?)(\d*)\.(\w+)$/.exec(src);
        const dst = m ? free(m[1].replace(/\/$/, ''), m[2], m[4]) : `${src}.copy`;
        if (/\/drawings\//.test(src)) {
          overrides.push(`<Override PartName="/${dst}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
          const drels = oget(relsOf(src));
          if (drels) {
            const out = drels.toString('utf8').replace(/Target="([^"]+)"/g, (a2, t2) => {
              const s2 = resolveT(src, t2); const d2 = oget(s2);
              if (!d2) return a2;
              const m2 = /^(.*\/)([A-Za-z]+?)(\d*)\.(\w+)$/.exec(s2);
              const n2 = m2 ? free(m2[1].replace(/\/$/, ''), `${m2[2]}f`, m2[4]) : `${s2}.copy`;
              putE(n2, d2);
              return `Target="${relT(dst, n2)}"`;
            });
            putE(relsOf(dst), out);
          }
        }
        putE(dst, data);
        return `Target="${relT(file, dst)}"`;
      });
      putE(relsOf(file), rels);
    }
    putE(file, xml);
    this.edit('[Content_Types].xml', (x) => x.replace('</Types>', `${overrides.join('')}</Types>`));
    // The workbook: the sheet, its relation, and the sheet-level names (print area) moved along.
    let rid = 1;
    const wrels = this.entries.find((x) => x.name === 'xl/_rels/workbook.xml.rels').data.toString('utf8');
    while (new RegExp(`Id="rIdS${rid}"`).test(wrels)) rid += 1;
    this.edit('xl/_rels/workbook.xml.rels', (x) => x.replace('</Relationships>', `<Relationship Id="rIdS${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${file.replace(/^xl\//, '')}"/></Relationships>`));
    const owb = oget('xl/workbook.xml').toString('utf8');
    const oSheets = [...owb.matchAll(/<sheet\b[^>]*\bname="([^"]+)"/g)].map((m) => unEsc(m[1]));
    const oIdx = oSheets.indexOf(srcName);
    const qName = `'${newName.replace(/'/g, "''")}'`;
    const srcRef = new RegExp(`(^|[^A-Za-z0-9_'])(?:'${srcName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'|${srcName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})!`, 'g');
    let firstPos = -1;
    const local = [...owb.matchAll(/<definedName\b[^>]*\blocalSheetId="(\d+)"[^>]*>[\s\S]*?<\/definedName>/g)].filter((m) => Number(m[1]) === oIdx).map((m) => m[0]);
    this.edit('xl/workbook.xml', (x) => {
      const sheets = [...x.matchAll(/<sheet\b[^>]*\/>/g)];
      const names = sheets.map((m) => unEsc((/\bname="([^"]+)"/.exec(m[0]) || [])[1] || ''));
      let pos = before !== null && names.includes(before) ? names.indexOf(before) : after !== null && names.includes(after) ? names.indexOf(after) + 1 : names.length;
      firstPos = pos;
      if (pos > names.length) pos = names.length;
      const maxId = Math.max(0, ...sheets.map((m) => Number((/\bsheetId="(\d+)"/.exec(m[0]) || [])[1] || 0)));
      const el = `<sheet name="${newName.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" sheetId="${maxId + 1}" r:id="rIdS${rid}"/>`;
      let out = pos < sheets.length ? x.replace(sheets[pos][0], `${el}${sheets[pos][0]}`) : x.replace('</sheets>', `${el}</sheets>`);
      // Sheet-level names of the sheets after it move one place.
      out = out.replace(/(<definedName\b[^>]*\blocalSheetId=")(\d+)(")/g, (a, p1, n, p3) => `${p1}${Number(n) >= pos ? Number(n) + 1 : n}${p3}`);
      const moved = local.map((d) => d.replace(/localSheetId="\d+"/, `localSheetId="${pos}"`).replace(srcRef, (a, pre) => `${pre}${qName}!`));
      if (moved.length) out = /<\/definedNames>/.test(out) ? out.replace('</definedNames>', `${moved.join('')}</definedNames>`) : out.replace('</sheets>', `</sheets><definedNames>${moved.join('')}</definedNames>`);
      // The workbook opens on the first sheet.
      return out.replace(/(<workbookView\b[^>]*?)\s+activeTab="\d+"/, '$1');
    });
    this.sheetFiles[newName] = file;
    // First sheet: it is the one selected when the workbook opens (one selected sheet, so Excel is not in group mode).
    if (firstPos === 0) {
      this.edit(file, (x) => x.replace(/<sheetView\b(?![^>]*tabSelected)/, '<sheetView tabSelected="1"'));
      for (const [nm, f] of Object.entries(this.sheetFiles)) {
        if (nm === newName) continue;
        if (this.sheets[nm]) this.sheets[nm].head = this.sheets[nm].head.replace(/\s+tabSelected="1"/g, '');
        else this.edit(f, (x) => x.replace(/\s+tabSelected="1"/g, ''));
      }
    }
    return file;
  }

  // Excel recalculates and rebuilds its calculation chain when it opens the file.
  toBuffer() { this.flush(); return writeZip(this.entries); }

  // The edited sheets back into the workbook's parts.
  flush() {
    for (const [name, sh] of Object.entries(this.sheets)) {
      const e = this.entries.find((x) => x.name === this.sheetFiles[name]);
      e.data = Buffer.from(sh.toXml(), 'utf8');
    }
  }
}

module.exports = { Workbook, Sheet, readZip, writeZip, crc32, colNum, splitRef, sharedStrings };
