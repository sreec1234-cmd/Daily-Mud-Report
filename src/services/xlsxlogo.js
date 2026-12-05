'use strict';
// Pictures placed in a merged cell range of an xlsx workbook (src/services/xlsxfill.js Workbook), centred and scaled to
// fit with their proportions kept. Used for the company and customer logos in the DMR header.
const { colNum, splitRef } = require('./xlsxfill');

const EMU_PX = 9525; const EMU_PT = 12700; const MDW = 7; // maximum digit width of the default font, pixels

// Column edges and row edges of a sheet, in EMU from the top left corner, up to the column / row asked for.
function sheetGrid(xml) {
  const fmt = /<sheetFormatPr\b([^>]*)>/.exec(xml);
  const attr = (s, k) => { const m = new RegExp(`\\b${k}="([^"]*)"`).exec(s || ''); return m ? m[1] : null; };
  const defW = Number(attr(fmt && fmt[1], 'defaultColWidth')) || 8.43;
  const defH = Number(attr(fmt && fmt[1], 'defaultRowHeight')) || 15;
  const cols = [...xml.matchAll(/<col\b([^>]*)\/?>/g)].map((m) => ({ min: Number(attr(m[1], 'min')), max: Number(attr(m[1], 'max')), w: Number(attr(m[1], 'width')), hidden: attr(m[1], 'hidden') === '1' }));
  const rows = new Map([...xml.matchAll(/<row\b([^>]*)>/g)].map((m) => [Number(attr(m[1], 'r')), { ht: Number(attr(m[1], 'ht')) || null, hidden: attr(m[1], 'hidden') === '1' }]));
  const colPx = (n) => { // n: 1-based
    const c = cols.find((x) => n >= x.min && n <= x.max);
    if (c && c.hidden) return 0;
    const w = c && c.w ? c.w : defW;
    return Math.trunc(((256 * w + Math.trunc(128 / MDW)) / 256) * MDW);
  };
  const rowPt = (n) => { const r = rows.get(n); if (r && r.hidden) return 0; return r && r.ht ? r.ht : defH; };
  return {
    colW: (i) => colPx(i + 1) * EMU_PX, // i: 0-based
    rowH: (i) => Math.round(rowPt(i + 1) * EMU_PT),
  };
}

// Position (EMU from the corner) to a cell and the offset in it.
function locate(pos, size) {
  let i = 0; let x = pos;
  while (x >= size(i) && size(i) > 0 && i < 20000) { x -= size(i); i += 1; }
  return { i, off: Math.max(0, Math.round(x)) };
}

// Anchor XML for a picture of w × h pixels in the merged range ref ("A1:M6") of a sheet, with a margin (EMU).
function anchorXml(sheetXml, range, w, h, relId, picId, name, margin = 60000) {
  const g = sheetGrid(sheetXml);
  const [a, b] = range.split(':');
  const { col: c1, row: r1 } = splitRef(a); const { col: c2, row: r2 } = splitRef(b || a);
  const ci1 = colNum(c1) - 1; const ci2 = colNum(c2) - 1; const ri1 = r1 - 1; const ri2 = r2 - 1;
  let x0 = 0; for (let i = 0; i < ci1; i++) x0 += g.colW(i);
  let y0 = 0; for (let i = 0; i < ri1; i++) y0 += g.rowH(i);
  let bw = 0; for (let i = ci1; i <= ci2; i++) bw += g.colW(i);
  let bh = 0; for (let i = ri1; i <= ri2; i++) bh += g.rowH(i);
  const aw = Math.max(1, bw - 2 * margin); const ah = Math.max(1, bh - 2 * margin);
  const s = Math.min(aw / w, ah / h);
  const pw = Math.round(w * s); const ph = Math.round(h * s);
  const px = x0 + (bw - pw) / 2; const py = y0 + (bh - ph) / 2;
  const f = { c: locate(px, g.colW), r: locate(py, g.rowH) };
  const t = { c: locate(px + pw, g.colW), r: locate(py + ph, g.rowH) };
  const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  return `<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${f.c.i}</xdr:col><xdr:colOff>${f.c.off}</xdr:colOff><xdr:row>${f.r.i}</xdr:row><xdr:rowOff>${f.r.off}</xdr:rowOff></xdr:from>`
    + `<xdr:to><xdr:col>${t.c.i}</xdr:col><xdr:colOff>${t.c.off}</xdr:colOff><xdr:row>${t.r.i}</xdr:row><xdr:rowOff>${t.r.off}</xdr:rowOff></xdr:to>`
    + `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${picId}" name="${esc(name)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>`
    + `<xdr:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>`
    + `<xdr:spPr><a:xfrm><a:off x="${Math.round(px)}" y="${Math.round(py)}"/><a:ext cx="${pw}" cy="${ph}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:twoCellAnchor>`;
}

const part = (wb, name) => { const e = wb.entries.find((x) => x.name === name); return e ? e.data.toString('utf8') : null; };
const put = (wb, name, data) => {
  const e = wb.entries.find((x) => x.name === name);
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
  if (e) e.data = buf; else wb.entries.push({ name, data: buf });
};
const resolve = (base, target) => {
  const parts = base.split('/').slice(0, -1);
  for (const p of target.split('/')) { if (p === '..') parts.pop(); else if (p !== '.') parts.push(p); }
  return parts.join('/');
};

// pics: [{ sheet, range, image: { data, ext, mime, width, height }, name, replace: true }]. replace: the pictures already
// anchored inside the range are taken out first (the template's own logo).
function placePictures(wb, pics) {
  let n = 0;
  for (const pic of pics) {
    if (!pic || !pic.image) continue;
    const sheetFile = wb.sheetFiles[pic.sheet];
    if (!sheetFile) continue;
    const sheetXml = part(wb, sheetFile);
    const relsName = sheetFile.replace(/([^/]+)$/, '_rels/$1.rels');
    let rels = part(wb, relsName) || '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    // The sheet's drawing, made when it has none.
    let dm = /<Relationship\b[^>]*Type="[^"]*\/drawing"[^>]*>/.exec(rels);
    let drawingName;
    if (dm) drawingName = resolve(sheetFile, /Target="([^"]+)"/.exec(dm[0])[1]);
    else {
      let k = 1; while (wb.entries.some((e) => e.name === `xl/drawings/drawing${k}.xml`)) k += 1;
      drawingName = `xl/drawings/drawing${k}.xml`;
      put(wb, drawingName, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"></xdr:wsDr>');
      rels = rels.replace('</Relationships>', `<Relationship Id="rIdDrw1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${k}.xml"/></Relationships>`);
      put(wb, relsName, rels);
      const sh = wb.sheet(pic.sheet);
      sh.tail = sh.tail.replace(/(<\/worksheet>)/, '<drawing r:id="rIdDrw1"/>$1');
      if (!/xmlns:r=/.test(sh.head)) sh.head = sh.head.replace(/<worksheet\b/, '<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"');
      wb.edit('[Content_Types].xml', (x) => x.replace('</Types>', `<Override PartName="/${drawingName}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`));
    }
    const dRelsName = drawingName.replace(/([^/]+)$/, '_rels/$1.rels');
    let dRels = part(wb, dRelsName) || '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    let drawing = part(wb, drawingName);
    // Take out the pictures that start inside the range.
    if (pic.replace) {
      const [a, b] = pic.range.split(':'); const { col: c1, row: r1 } = splitRef(a); const { col: c2, row: r2 } = splitRef(b || a);
      drawing = drawing.replace(/<xdr:(?:twoCellAnchor|oneCellAnchor)\b[\s\S]*?<\/xdr:(?:twoCellAnchor|oneCellAnchor)>/g, (anc) => {
        const col = Number((/<xdr:from><xdr:col>(\d+)<\/xdr:col>/.exec(anc) || [])[1]);
        const row = Number((/<xdr:row>(\d+)<\/xdr:row>/.exec(anc) || [])[1]);
        return /<xdr:pic>/.test(anc) && col >= colNum(c1) - 1 && col <= colNum(c2) - 1 && row >= r1 - 1 && row <= r2 - 1 ? '' : anc;
      });
    }
    n += 1;
    let mi = 1; while (wb.entries.some((e) => e.name === `xl/media/logo${mi}.${pic.image.ext}`)) mi += 1;
    const media = `xl/media/logo${mi}.${pic.image.ext}`;
    put(wb, media, pic.image.data);
    const ext = pic.image.ext;
    wb.edit('[Content_Types].xml', (x) => (new RegExp(`<Default Extension="${ext}"`, 'i').test(x) ? x : x.replace('<Default ', `<Default Extension="${ext}" ContentType="${pic.image.mime}"/><Default `)));
    let ri = 1; while (new RegExp(`Id="rIdLogo${ri}"`).test(dRels)) ri += 1;
    const relId = `rIdLogo${ri}`;
    dRels = dRels.replace('</Relationships>', `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/logo${mi}.${ext}"/></Relationships>`);
    put(wb, dRelsName, dRels);
    const ids = [...drawing.matchAll(/<xdr:cNvPr id="(\d+)"/g)].map((m) => Number(m[1]));
    const picId = Math.max(1, ...ids) + 1;
    drawing = drawing.replace('</xdr:wsDr>', `${anchorXml(sheetXml, pic.range, pic.image.width, pic.image.height, relId, picId, pic.name || 'Logo')}</xdr:wsDr>`);
    // Relations of pictures taken out are dropped.
    dRels = dRels.replace(/<Relationship\b[^>]*\/>/g, (r) => { const id = (/\bId="([^"]+)"/.exec(r) || [])[1]; return /\/image"/.test(r) && !drawing.includes(`r:embed="${id}"`) ? '' : r; });
    put(wb, dRelsName, dRels);
    put(wb, drawingName, drawing);
  }
  // Pictures no drawing uses any more are left out of the file.
  const used = new Set();
  for (const e of wb.entries) {
    if (!/^xl\/drawings\/_rels\//.test(e.name)) continue;
    for (const m of e.data.toString('utf8').matchAll(/Target="([^"]+)"/g)) used.add(resolve(e.name.replace('_rels/', '').replace(/\.rels$/, ''), m[1]));
  }
  if (n) wb.entries = wb.entries.filter((e) => !/^xl\/media\//.test(e.name) || used.has(e.name));
  return n;
}

module.exports = { placePictures, anchorXml, sheetGrid };
