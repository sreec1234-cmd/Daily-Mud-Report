'use strict';
// Reads the parts of a programme document (PDDP, drilling programme, well proposal) that are not tables:
// the numbered chapters, the "label | value" pairs of the well data grids, and the text of every chapter,
// so nothing in the document is lost when only some of it fits a table in the program.
//
// Works on the document model of services/document.js (PDF pages or worksheets as lines of cells).
const D = require('./document');

const EMPTY = /^(-+|–|—|null|n\/?a|nil|none|no data|tbc|tba|\.)$/i;
const isEmptyValue = (v) => !D.clean(v) || EMPTY.test(D.clean(v));
// A label has letters, is short, and is not a number with a unit.
const isLabel = (t) => {
  const s = D.clean(t);
  return s.length >= 2 && s.length <= 70 && /[a-z]{2}/i.test(s) && !/^[-\d.,\s"'/]+(ft|m|ppg|psi|in)?$/i.test(s);
};
const centre = (c) => (c.x0 + c.x1) / 2;

// Page furniture (the document title on every page, "2 of 5", page numbers) is not content.
function furniture(doc) {
  const pdfPages = doc.blocks.filter((b) => b.kind === 'pdf');
  const counts = new Map();
  for (const b of pdfPages) {
    const seen = new Set();
    for (const l of b.lines) {
      const t = l.cells.map((c) => c.text).join(' ');
      if (seen.has(t)) continue;
      seen.add(t);
      counts.set(t, (counts.get(t) || 0) + 1);
    }
  }
  const repeated = new Set([...counts].filter(([, n]) => pdfPages.length >= 2 && n >= Math.max(2, pdfPages.length * 0.6)).map(([t]) => t));
  return (line) => {
    const t = line.cells.map((c) => c.text).join(' ');
    return repeated.has(t) || /^(page\s*)?\d+\s*(of|\/)\s*\d+$/i.test(t) || /^page \d+$/i.test(t);
  };
}

// Chapter headings: "1. Well Objectives", "5 CASING PROGRAMME", "SECTION 3 - MUD"; sub-headings "I. Landing", "a) ...".
const HEAD = /^(?:section\s+)?(\d{1,2}(?:\.\d{1,2})?)[.)]?\s+([A-Za-z][^:]{2,70})$/;
const SUB = /^([IVX]{1,4}|[a-h])[.)]\s+([A-Za-z].{2,60})$/;
function headingOf(line) {
  if (line.cells.length > 2) return null;
  const t = D.clean(line.cells.map((c) => c.text).join(' '));
  if (t.length > 80 || /\d{3,}/.test(t.replace(/^\S+/, ''))) return null;
  let m = t.match(HEAD);
  if (m && !/^\d+(\.\d+)?\s*(ft|m|ppg|in|psi|bbl|%)\b/i.test(t)) return { level: 1, no: m[1], title: D.clean(m[2]), text: t };
  m = t.match(SUB);
  if (m) return { level: 2, no: m[1], title: D.clean(m[2]), text: t };
  return null;
}

// A line of a table: five cells or more that do not alternate label, value (label, value, label, value…).
function tableLike(l) {
  const n = l.cells.length;
  if (n < 5) return false;
  const kv = n % 2 === 0 && l.cells.every((c, k) => k % 2 === 1 || isLabel(c.text)) && !l.cells.every((c, k) => k % 2 === 0 || isLabel(c.text));
  return !kv;
}

// Key / value pairs. Grids of consecutive lines with the same even number of cells, aligned in columns,
// are read as label, value, label, value. A line on its own is read as "label: value" or "label | value".
function pairsOf(lines) {
  const out = [];
  const push = (label, value, line) => {
    const l = D.clean(label).replace(/[:：]\s*$/, '');
    const v = D.clean(value);
    if (!l || !isLabel(l)) return;
    out.push({ label: l, value: isEmptyValue(v) ? '' : v, y: line.y });
  };
  // Pieces of one label printed apart ("For ESP Tangent" "at depth (ft)") are one cell.
  lines = lines.map((raw) => {
    const cells = [];
    for (const c of raw.cells) {
      const p = cells[cells.length - 1];
      if (p && c.x0 - p.x1 < (raw.fs || 8) * 0.8 && isLabel(p.text) && isLabel(c.text)) cells[cells.length - 1] = { ...p, text: `${p.text} ${c.text}`, x1: c.x1 };
      else cells.push(c);
    }
    return { ...raw, cells };
  });
  // Lines of a table (many cells: a header or data row, with the wrapped lines around it) are not pairs.
  const zones = [];
  for (const l of lines) {
    if (!tableLike(l)) continue;
    const z = zones[zones.length - 1];
    const f = l.fs || 8;
    if (z && l.y - z.y1 < f * 15) z.y1 = l.y + f * 2.5; else zones.push({ y0: l.y - f * 6, y1: l.y + f * 2.5 });
  }
  const inTable = (l) => zones.some((z) => l.y >= z.y0 && l.y <= z.y1);
  lines = lines.filter((l) => !inTable(l));
  for (const l of lines) {
    const { cells } = l;
    const n = cells.length;
    if (n >= 2 && n <= 8 && n % 2 === 0 && cells.every((c, k) => k % 2 === 1 || isLabel(c.text))) {
      for (let k = 0; k < n; k += 2) push(cells[k].text, cells[k + 1].text, l);
    } else if (n === 1) {
      const m = cells[0].text.match(/^([^:]{2,60}):\s*(.+)$/);
      if (m && !/^https?$/i.test(m[1])) push(m[1], m[2], l);
    } else if (n === 3 && isLabel(cells[0].text) && cells.slice(1).every((c) => !isLabel(c.text) || /\.(pdf|xlsx?|docx?|pptx?|txt)$/i.test(c.text))) {
      push(cells[0].text, cells.slice(1).map((c) => c.text).join('; '), l);
    }
  }
  return out;
}

const lineText = (l) => {
  // Cells far apart are columns: keep them apart with a wide space.
  let s = '';
  l.cells.forEach((c, i) => { s += (i ? (c.x0 - l.cells[i - 1].x1 > (l.fs || 8) * 1.5 ? '   ' : ' ') : '') + c.text; });
  return s;
};

// The document as chapters: { no, title, pairs, text } in reading order. Text before the first heading is
// the "Document" chapter.
function chapters(doc) {
  const skip = furniture(doc);
  const out = [];
  let cur = { no: '', title: 'Document', level: 1, lines: [], pages: new Set() };
  out.push(cur);
  let sub = null;
  let lastNo = 0;
  for (const b of doc.blocks) {
    for (const l of b.lines) {
      if (skip(l)) continue;
      let h = headingOf(l);
      // Chapters are numbered in order: "2. EFT to be provided…" after chapter 8 is a list item, not a chapter.
      if (h && h.level === 1) {
        const n = Number(h.no);
        if (!(n > lastNo && n <= lastNo + 3) && !(h.no.includes('.') && Math.floor(n) === lastNo)) h = null;
        else if (!h.no.includes('.')) lastNo = n;
      }
      if (h && h.level === 1 && h.no.includes('.')) h = { ...h, level: 2 };
      if (h && h.level === 1) {
        cur = { no: h.no, title: h.title, level: 1, lines: [], pages: new Set([b.name]) };
        out.push(cur);
        sub = null;
        continue;
      }
      if (h && h.level === 2) sub = h.title;
      cur.pages.add(b.name);
      cur.lines.push({ ...l, sub, block: b.name });
    }
  }
  return out.filter((c) => c.lines.length || c.no).map((c) => {
    const text = [];
    let lastBlock = null; let lastY = null;
    for (const l of c.lines) {
      if (lastBlock === l.block && lastY !== null && l.y - lastY > (l.fs || 8) * 3) text.push('');
      text.push(lineText(l));
      lastBlock = l.block; lastY = l.y;
    }
    // Pairs are read per page so lines of two pages are never one grid.
    const pairs = [];
    for (const blk of [...new Set(c.lines.map((l) => l.block))]) pairs.push(...pairsOf(c.lines.filter((l) => l.block === blk)).map((p) => ({ ...p, sub: (c.lines.find((l) => l.y === p.y && l.block === blk) || {}).sub || null })));
    return { no: c.no, title: c.title, pages: [...c.pages], pairs: pairs.map(({ y, ...p }) => p), text: text.join('\n').replace(/\n{3,}/g, '\n\n').trim() };
  });
}

// ---------- well master fields ----------
const WELL_TYPES = ['Exploration', 'Appraisal', 'Development', 'Injector', 'Workover', 'Re-entry', 'Sidetrack'];
const FT = 0.3048;
const norm = (s) => D.clean(s).toLowerCase().replace(/[()[\].,:]/g, ' ').replace(/\s+/g, ' ').trim();

// Each well field: label patterns, best first; how to read the value.
const WELL_FIELDS = [
  { key: 'name', label: 'Well name', re: [/^(afe |planned |proposed )?well name$/, /^well (name|no|number|id)\b/, /^well$/], not: /profile|type|offset|injector|producer/ },
  { key: 'rig_name', label: 'Rig', re: [/^rig( name| no| number)?$/, /^drilling (rig|contractor rig)$/, /^rig\b/], not: /up|down|move|release|time/ },
  { key: 'field', label: 'Field', re: [/^(oil ?)?field( name)?$/] },
  { key: 'client_name', label: 'Client / operator', re: [/^(operator|client|company|operating company)( name)?$/] },
  { key: 'contractor_name', label: 'Drilling contractor', re: [/^(drilling )?contractor( name)?$/] },
  { key: 'country', label: 'Country', re: [/^country$/] },
  { key: 'location', label: 'Location', re: [/^(location|area|block|concession|lease|pad|pad name|cluster)$/] },
  { key: 'well_number', label: 'Well number', re: [/^(uwi|api( no| number)?|well id|unique well identifier)$/] },
  { key: 'contract_ref', label: 'Contract / AFE reference', re: [/^(afe|afe no|afe number|contract|contract no|contract ref|po number)$/] },
  { key: 'environment', label: 'Onshore / Offshore', re: [/^(environment|onshore ?\/ ?offshore|location type)$/] },
  { key: 'planned_spud_date', label: 'Planned spud date', re: [/^(planned |expected |estimated )?spud( date)?$/] },
  { key: 'planned_td', label: 'Planned total depth', re: [/total (drilling )?depth.*\bmd\b/, /^(planned |proposed )?td.*\bmd\b/, /^(planned |proposed )?(total depth|td)( \S+)?$/], not: /tvd|ss\b|subsea/ },
  { key: 'well_type', label: 'Well type', re: [/^well (type|category|class|purpose)$/, /^(well )?extension$/, /^type of well$/] },
];

function dateOf(v) {
  const s = D.clean(v);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
}

// The well type the program uses, from the document's words (codes such as "SP" are not guessed).
function wellTypeOf(pairs) {
  for (const p of pairs) {
    const v = p.value;
    if (!v) continue;
    const exact = WELL_TYPES.find((t) => t.toLowerCase() === v.toLowerCase() || (t === 'Re-entry' && /^re-?entry$/i.test(v)));
    if (exact) return { value: exact, from: p };
    if (/side ?track|^st\d*$/i.test(v)) return { value: 'Sidetrack', from: p, note: `"${p.label}: ${v}" read as a sidetrack` };
    if (/^(producer|single producer|oil producer|development)/i.test(v)) return { value: 'Development', from: p, note: `"${p.label}: ${v}" read as a development well` };
    if (/^(water |gas )?injector|disposal/i.test(v)) return { value: 'Injector', from: p, note: `"${p.label}: ${v}" read as an injector` };
    if (/^explor|wildcat/i.test(v)) return { value: 'Exploration', from: p };
    if (/^apprais/i.test(v)) return { value: 'Appraisal', from: p };
  }
  return null;
}

// Suggested well master values: [{ key, label, value, display, source, note }]. Depths in metres.
function wellFields(chs, depthUnit = 'ft') {
  const all = chs.flatMap((c) => c.pairs.map((p) => ({ ...p, chapter: c.title })));
  const out = [];
  for (const f of WELL_FIELDS) {
    const cand = [];
    f.re.forEach((re, rank) => {
      for (const p of all) {
        const n = norm(p.label);
        if (re.test(n) && !(f.not && f.not.test(n))) cand.push({ p, rank });
      }
    });
    cand.sort((a, b) => a.rank - b.rank || (b.p.value ? 1 : 0) - (a.p.value ? 1 : 0));
    if (f.key === 'well_type') {
      const t = wellTypeOf([...cand.filter((c) => /extension/.test(norm(c.p.label))), ...cand.filter((c) => !/extension/.test(norm(c.p.label)))].map((c) => c.p));
      if (t) out.push({ key: f.key, label: f.label, value: t.value, display: t.value, source: `${t.from.label}: ${t.from.value}`, note: t.note || null });
      continue;
    }
    const hit = cand.find((c) => c.p.value);
    if (!hit) continue;
    const p = hit.p;
    if (f.key === 'planned_td') {
      const v = D.parseNum(p.value.split(/\s+/)[0]);
      if (v === null || v <= 0) continue;
      const u = /\(m\)|\bm\b|metre|meter/i.test(p.label) && !/\bft\b|feet/i.test(p.label) ? 'm' : /\bft\b|feet/i.test(`${p.label} ${p.value}`) ? 'ft' : depthUnit;
      out.push({ key: 'planned_td_m', label: f.label, value: u === 'ft' ? Math.round(v * FT * 1000) / 1000 : v, display: `${v} ${u}`, source: `${p.label}: ${p.value}`, note: null });
      continue;
    }
    if (f.key === 'planned_spud_date') {
      const d = dateOf(p.value);
      if (d) out.push({ key: f.key, label: f.label, value: d, display: d, source: `${p.label}: ${p.value}`, note: null });
      continue;
    }
    if (f.key === 'environment') {
      const e = /off/i.test(p.value) ? 'Offshore' : /on/i.test(p.value) ? 'Onshore' : null;
      if (e) out.push({ key: f.key, label: f.label, value: e, display: e, source: `${p.label}: ${p.value}`, note: null });
      continue;
    }
    out.push({ key: f.key, label: f.label, value: p.value, display: p.value, source: `${p.label}: ${p.value}`, note: null });
  }
  // No location given: the surface coordinates are the location.
  if (!out.some((o) => o.key === 'location')) {
    const e = all.find((p) => p.value && /surface/i.test(p.label) && /\b(e|east|easting|x)\b\.?/i.test(norm(p.label)) && D.parseNum(p.value) !== null);
    const n = all.find((p) => p.value && /surface/i.test(p.label) && /\b(n|north|northing|y)\b\.?/i.test(norm(p.label)) && D.parseNum(p.value) !== null);
    if (e && n) {
      const sys = (e.label.match(/\(([^)]+)\)/) || [])[1];
      const v = `Surface ${/utm/i.test(e.label) ? 'UTM ' : ''}${sys ? `(${sys}) ` : ''}E ${e.value}, N ${n.value}`;
      out.push({ key: 'location', label: 'Location', value: v, display: v, source: `${e.label}: ${e.value}; ${n.label}: ${n.value}`, note: 'Surface coordinates used as the location' });
    }
  }
  return out;
}

// Whole read: chapters, well field suggestions, and a count of what was found.
function readProgrammeDocument(doc, depthUnit) {
  const chs = chapters(doc);
  return { chapters: chs, well: wellFields(chs, depthUnit), pairs: chs.reduce((n, c) => n + c.pairs.filter((p) => p.value).length, 0) };
}

module.exports = { readProgrammeDocument, chapters, pairsOf, wellFields, headingOf, WELL_TYPES };
