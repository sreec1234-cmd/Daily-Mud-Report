'use strict';
// Reads drilling programmes (PDDP) and mud programmes laid out as documents (Excel or PDF): finds the
// hole sizes, casing programme, formation tops and per-interval mud properties wherever they are on the
// pages, and turns them into rows for the import wizard. Every value is taken from the document; where a
// value has to be inferred (for example a hole size matched to a casing), the row says so in a warning.
const D = require('./document');
const Pages = require('./mudprog-pages');

// ---------- table specifications ----------
const FORMATION_TABLE = {
  cols: [
    { key: 'name', re: /formation|lithology \(top\)|horizon/i, not: /thickness|evaluation|sampling|^.{60,}$/i, required: true },
    { key: 'md', re: /drilling depth|\bmd\b|md-kb|measured|depth \(ft\)|^depth/i, not: /tvd|toc|casing/i, required: true },
    { key: 'tvd', re: /tvd/i, not: /ss|sub ?sea|casing|inclination/i },
    { key: 'mw', re: /mud\s*weight|\bmw\b/i },
    { key: 'mud_type', re: /mud\s*type|fluid type|mud system/i },
    { key: 'pore', re: /pore/i },
    { key: 'lithology', re: /^lithology$|rock type/i },
  ],
  minCols: 2,
  // The name may be on wrapped lines above and below the depths ("Landing / Point"), so it is not required here.
  isRow: (v) => (!v.name || !/^\d/.test(v.name)) && D.parseNum(firstToken(v.md)) !== null && (!!v.name || !!v.tvd || !!v.mw),
  stop: /^(gas hazards|fault hazards|note|attachments|drilling hazards|\d+\.\s|open hole logs|mud logging|formation sampling|interval drilling fluids|products?\b|contingency|volume|recommended|solids control|•)/i,
};
const CASING_TABLE = {
  cols: [
    { key: 'hole', re: /^section$|hole size|^hole$/i },
    { key: 'name', re: /casing program|^(casing )?type$|^string|description/i },
    { key: 'size', re: /size|^od\b|casing od/i, not: /hole|perf|charge|tubing|^section$/i, required: true },
    { key: 'weight', re: /weight|ppf/i },
    { key: 'grade', re: /grade/i },
    { key: 'md', re: /setting depth|set at|\bmd\b|depth/i, not: /tvd|toc|top|formation/i, required: true },
    { key: 'formation', re: /formation/i },
    { key: 'top', re: /casing top|liner top|hanger/i },
    { key: 'remark', re: /remarks?$/i, not: /general/i },
  ],
  minCols: 2,
  isRow: (v) => D.parseSize(v.size) !== null && D.parseNum(firstToken(v.md)) !== null,
  stop: /^(general remarks|note|casing attachments|proposed|\d+\.\s|for lower|\*3 casing|before lowering)/i,
};
const HOLE_TABLE = {
  cols: [
    { key: 'name', re: /^(oh logs|section|interval)$/i },
    { key: 'size', re: /hole\s*size|open hole size|^hole size/i, required: true },
    { key: 'from', re: /^from\b|from \(/i },
    { key: 'to', re: /^to\b|to \(/i },
  ],
  minCols: 1,
  isRow: (v) => D.parseSize(v.size) !== null,
  stop: /^(note|\*|remarks|cased hole|\d+\.\s|mud logging|wl logs|real time|surveys)/i,
};

function firstToken(s) { return D.clean(s).split(' ')[0] || ''; }

// Depth unit of the document when a header does not say: the unit most often written after depths.
function documentDepthUnit(text) {
  const ft = (text.match(/\b\d[\d,.]*\s*(?:'|ft|feet|ftmd|ftbkbe|ft\.?\s*md|ft\.?\s*tvd)\b|\(ft\)|ft\.md|ftmd|ftb ?kbe|ft md|ftdd|fttvd/gi) || []).length;
  const m = (text.match(/\b\d[\d,.]*\s*(?:m|mmd|m md|mtvd)\b|\(m\)|m\.md|\bmd ?\(m\)/gi) || []).length;
  return ft >= m ? 'ft' : 'm';
}
function depthUnitOf(header, fallback) { return D.unitIn(header, 'depth') || fallback; }

// Best occurrence of a table: most columns recognised, then most rows (ties: the first).
function best(tables, pred = () => true) {
  const score = (t) => Object.keys(t.header).length * 1000 + t.rows.length;
  return tables.filter(pred).reduce((a, b) => (!a || score(b) > score(a) ? b : a), null);
}

function formationTops(doc, depthFallback) {
  const tables = D.findTables(doc, FORMATION_TABLE);
  if (!tables.length) return null;
  // A table continued over several pages appears as several occurrences with the same columns: join them.
  const main = best(tables);
  const sameCols = (t) => Object.keys(t.header).sort().join() === Object.keys(main.header).sort().join();
  const parts = tables.filter((t) => t === main || sameCols(t));
  const rows = [];
  const seen = new Set();
  for (const t of parts) {
    for (const r of t.rows) {
      const key = `${r.name}|${r.md}|${r.mw || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(r);
    }
  }
  const unit = depthUnitOf(main.header.md, depthFallback);
  const mwUnit = D.unitIn(`${main.header.mw || ''}`, 'mud_weight') || D.unitIn(main.headerText, 'mud_weight') || 'ppg';
  const out = [];
  // Lithology tops tables (mud programmes) give the rock type in an untitled column next to the name.
  const splitRock = /lithology/i.test(main.header.name || '') && main.header.lithology === undefined;
  for (const r of rows) {
    if (!r.name) continue;
    const md = D.parseNum(firstToken(r.md));
    if (md === null) continue;
    let name = D.clean(r.name);
    let lith = r.lithology ? D.clean(r.lithology) : null;
    const rock = splitRock && name.match(/^(.+?)\s+(sand(?:stone)?|dolomite|limestone|anhydrite|shale|salt|clay(?:stone)?|marl|siltstone|chalk|evaporites?|carbonates?)$/i);
    if (rock) { name = rock[1]; lith = rock[2]; }
    const mw = r.mw ? D.parseRange(r.mw) : null;
    // Several rows for one formation (mud weight changes at a casing point): keep the formation once, keep every weight.
    const prev = out.find((x) => x.name.toLowerCase() === name.toLowerCase() && Math.abs(x.md - md) < 0.01);
    // A word broken over two lines keeps its hyphen only ("non- damaging" → "non-damaging").
    const mudType = r.mud_type ? D.clean(r.mud_type).replace(/([A-Za-z])-\s+(?=[a-z])/g, '$1-') : null;
    if (prev) { if (mw) prev.mw.push(mw); if (mudType && !prev.mud_type) prev.mud_type = mudType; continue; }
    out.push({ name, md, tvd: D.parseNum(firstToken(r.tvd)), mw: mw ? [mw] : [], mud_type: mudType, lithology: lith, pore: r.pore || null });
  }
  out.sort((a, b) => a.md - b.md);
  return { unit, mwUnit, rows: out, source: parts.map((t) => t.block).filter((v, i, a) => a.indexOf(v) === i) };
}

// The occurrences of a table with the same columns as its largest one (a table continued on later pages).
function joined(tables, keyOf) {
  const main = best(tables);
  if (!main) return null;
  const cols = Object.keys(main.header).sort().join();
  const rows = []; const seen = new Set(); const blocks = [];
  for (const t of tables.filter((x) => Object.keys(x.header).sort().join() === cols)) {
    if (!blocks.includes(t.block)) blocks.push(t.block);
    for (const r of t.rows) { const k = keyOf(r); if (!seen.has(k)) { seen.add(k); rows.push(r); } }
  }
  return { ...main, rows, blocks };
}

function casingProgramme(doc, depthFallback) {
  const t = joined(D.findTables(doc, CASING_TABLE), (r) => `${r.size}|${r.md}|${r.name || ''}`);
  if (!t) return null;
  t.block = t.blocks.join(', ');
  const unit = depthUnitOf(`${t.header.md} ${t.headerText}`, depthFallback);
  const rows = t.rows.map((r) => ({
    hole: r.hole ? D.parseSize(r.hole) : null,
    name: r.name ? D.clean(r.name) : null,
    size: D.parseSize(r.size),
    md: D.parseNum(firstToken(r.md)),
    weight: r.weight ? (String(r.weight).replace(/from\s+[\d.,]+\s*ft\s*to\s*[\d.,]+\s*ft/gi, ' ').match(/\d+(\.\d+)?/) || [null])[0] : null,
    grade: r.grade ? firstToken(r.grade) : null,
    // Depths printed under the formation name (PDF layouts) are dropped; "30ft into Dammam" is kept.
    formation: r.formation ? D.clean(String(r.formation).replace(/(^|\s)\d{3,}(\.\d+)?(?=\s|$)/g, ' ').replace(/(^|\s)[-–]+(?=\s|$)/g, ' ')) || null : null,
    // A string already in the well (sidetracks, re-entries): "Existing old casing".
    existing: /\bexisting\b|\bold casing\b/i.test(r.remark || ''),
  }));
  // An "open hole" line in a casing table gives the size of the last hole, not a casing.
  for (const r of rows) if (/open ?hole/i.test(r.name || '')) { r.openHole = true; r.hole = r.hole || r.size; }
  return { unit, rows, source: t.block };
}

function holeSizes(doc, depthFallback) {
  const tables = D.findTables(doc, HOLE_TABLE);
  // Mud logging and sampling tables also list a hole size with from / to; they cover one interval only.
  const holeTables = tables.filter((t) => !/ml services|mud logging|sampling|coring/i.test(t.headerText));
  const withDepths = best(holeTables, (t) => t.header.from !== undefined && t.header.to !== undefined && t.rows.length >= 2);
  const t = withDepths || best(holeTables);
  if (!t) return null;
  const unit = depthUnitOf(`${t.header.from || ''} ${t.header.to || ''} ${t.headerText}`, depthFallback);
  const seen = new Set();
  const rows = [];
  for (const r of t.rows) {
    const size = D.parseSize(r.size);
    if (seen.has(size)) continue;
    seen.add(size);
    rows.push({ size, name: r.name || null, from: r.from ? D.parseNum(firstToken(r.from)) : null, to: r.to ? D.parseNum(firstToken(r.to)) : null });
  }
  return { unit, rows, hasDepths: !!withDepths && rows.some((r) => r.from !== null && r.to !== null), source: t.block };
}

const toUnit = (v, from, to) => (v === null || v === undefined || from === to ? v : from === 'ft' && to === 'm' ? v * 0.3048 : v / 0.3048);
const round = (v, d = 2) => (v === null || v === undefined ? null : Math.round(v * 10 ** d) / 10 ** d);
const uniq = (a) => a.filter((v, i) => v && a.findIndex((x) => String(x).toLowerCase() === String(v).toLowerCase()) === i);

// ---------- PDDP ----------
// A workbook may hold more than one well programme (pilot hole and horizontal, one per sheet): each sheet
// that gives hole sections on its own becomes a separate result. Otherwise the whole document is read as one.
function extractPddp(doc) {
  const text = D.docText(doc);
  const fallback = documentDepthUnit(text);
  const allTops = formationTops(doc, fallback);
  const results = [];
  if (doc.kind === 'excel' && doc.blocks.length > 1) {
    for (const b of doc.blocks) {
      const one = { kind: doc.kind, blocks: [b] };
      const x = extractPddpFrom(one, { fallback, fallbackTops: allTops, label: b.name });
      if (x && x.sections.length) results.push(x);
    }
  }
  if (!results.length) {
    const x = extractPddpFrom(doc, { fallback, fallbackTops: allTops, label: null });
    if (x) results.push(x);
  }
  return results;
}

function extractPddpFrom(doc, { fallback, fallbackTops, label }) {
  const notes = [];
  const ownTops = formationTops(doc, fallback);
  // Formation tops from this sheet; if none, the document's (for example a separate "Tops" sheet).
  const tops = ownTops || fallbackTops;
  const casing = casingProgramme(doc, fallback);
  const holes = holeSizes(doc, fallback);
  const unit = (holes && holes.hasDepths && holes.unit) || (casing && casing.unit) || (tops && tops.unit) || fallback;
  const conv = (v, u) => round(toUnit(v, u, unit));

  let sections = [];
  if (holes && holes.hasDepths) {
    sections = holes.rows.filter((r) => r.from !== null && r.to !== null).map((r) => ({ size: r.size, name: r.name, from: conv(r.from, holes.unit), to: conv(r.to, holes.unit) }));
    notes.push(`Hole sections from the hole-size table (${holes.source}).`);
  } else if (casing && casing.rows.length) {
    const strings = casing.rows.filter((r) => !/tie ?back/i.test(r.name || '')).sort((a, b) => a.md - b.md);
    let from = 0;
    let inside = null;
    for (const c of strings) {
      const to = conv(c.md, casing.unit);
      // A string set at the same depth as the one before (a sidetrack window in the existing casing): the next
      // section starts inside it.
      if (to <= from) { if (!c.openHole) inside = c; continue; }
      sections.push({ size: c.hole, from, to, casing: c.openHole ? null : c, openHole: c.openHole, inside });
      inside = null;
      from = to;
    }
    notes.push(`Hole sections from the casing setting depths (${casing.source}).`);
  }
  // Casing for each section: the string named for the section, else the one set at the section TD.
  if (casing) {
    for (const s of sections) {
      if (s.casing || s.openHole) continue;
      const tol = Math.max(unit === 'ft' ? 60 : 20, s.to * 0.01);
      s.casing = casing.rows.find((c) => c.hole !== null && Math.abs(c.hole - s.size) < 0.01 && !/tie ?back/i.test(c.name || '') && Math.abs(conv(c.md, casing.unit) - s.to) <= tol)
        || casing.rows.find((c) => !/tie ?back/i.test(c.name || '') && Math.abs(conv(c.md, casing.unit) - s.to) <= tol) || null;
    }
  }
  const listed = holes ? holes.rows.map((r) => r.size).sort((a, b) => a - b) : [];
  // An open hole line gives the completion size (4-1/2" screens, slotted liner) more often than the bit:
  // when the document lists a hole size that fits inside the casing above and is larger than that size,
  // the open hole is that size.
  sections.forEach((s, i) => {
    if (!s.openHole) return;
    const above = sections.slice(0, i).reverse().find((x) => x.casing && x.casing.size);
    const fit = listed.filter((h) => h > (s.size || 0) + 0.5 && (!above || h < above.casing.size)).pop();
    if (fit && fit !== s.size) {
      if (s.size) s.completion = s.size;
      s.size = fit;
      s.inferred = `Open hole ${D.sizeLabel(fit)}: the hole size listed in the document that fits inside the ${above ? `${D.sizeLabel(above.casing.size)} casing` : 'casing above'}${s.completion ? ` (the casing table gives ${D.sizeLabel(s.completion)} for this open hole, read as the completion size)` : ''}`;
    }
  });
  // Hole size missing (casing table without a hole column): the smallest listed hole size larger than the casing.
  for (const s of sections) {
    if (s.size || !s.casing) continue;
    const fit = listed.find((h) => h > s.casing.size + 0.5);
    if (fit) { s.size = fit; s.inferred = `Hole size ${D.sizeLabel(fit)} matched to the ${D.sizeLabel(s.casing.size)} casing from the hole sizes listed in the document`; }
  }
  // A sidetrack or re-entry lists the strings already in the well ("existing old casing") above the window: they
  // are not drilled, so they are not hole sections. They are named in the remarks of the first drilled section.
  const lead = [];
  while (sections.length > 1 && sections[0].casing && sections[0].casing.existing && sections.slice(1).some((x) => !(x.casing && x.casing.existing))) lead.push(sections.shift());
  if (lead.length) {
    const first = sections[0];
    first.existingAbove = [...lead.map((x) => x.casing), ...(first.inside && !lead.some((x) => x.casing === first.inside) ? [first.inside] : [])];
    first.inside = null;
    notes.push(`${first.existingAbove.length} existing casing strings (sidetrack or re-entry) are not hole sections; they are listed in the remarks of the first drilled section.`);
  }
  // Formations, mud weight and mud type per section from the formation tops.
  const mudTypes = mudTypeIntervals(doc, tops, unit);
  const rows = sections.map((s, i) => {
    const inSec = tops ? tops.rows.filter((f) => { const md = conv(f.md, tops.unit); return md >= s.from - 0.01 && md < s.to - 0.01; }) : [];
    const atShoe = tops ? tops.rows.filter((f) => Math.abs(conv(f.md, tops.unit) - s.from) < 0.02) : [];
    // Mud weights: rows for formations drilled in the section; where a formation has two rows (one per
    // section, at a casing point), the second belongs to the deeper section.
    const ws = [];
    for (const f of inSec) {
      if (!f.mw.length) continue;
      const shoe = atShoe.includes(f) && f.mw.length > 1;
      ws.push(shoe ? f.mw[f.mw.length - 1] : f.mw[0]);
    }
    const maxMw = ws.length ? Math.max(...ws.map((w) => (w.max ?? w.min))) : null;
    const minMw = ws.length ? Math.min(...ws.map((w) => (w.min ?? w.max))) : null;
    const types = uniq(inSec.map((f) => f.mud_type).filter(Boolean).map((t) => t.replace(/\s+/g, ' ')));
    const mt = types.length ? types.join(' / ') : (mudTypes.find((m) => s.from >= m.from - 0.01 && s.from < m.to) || {}).type || null;
    const c = s.casing;
    let title = s.openHole ? 'open hole' : c && c.name && !/^casing$|^liner$/i.test(c.name) ? c.name : c && c.name ? `${D.sizeLabel(c.size)} ${c.name}` : '';
    if (c && c.existing) title = `existing ${D.sizeLabel(c.size)} ${c.name || 'casing'}`;
    const remarks = [];
    if (c) remarks.push(`${c.existing ? 'Existing casing' : 'Casing'} ${D.sizeLabel(c.size)}${c.weight ? ` ${c.weight} ppf` : ''}${c.grade ? ` ${c.grade}` : ''} set at ${c.md} ${casing.unit}${c.formation ? ` in ${c.formation}` : ''}`);
    if (s.existingAbove) remarks.push(`Drilled from ${s.from} ${unit}. Existing casing in the well: ${s.existingAbove.map((x) => `${D.sizeLabel(x.size)} ${x.name || 'casing'}${x.weight ? ` ${x.weight} ppf` : ''}${x.grade ? ` ${x.grade}` : ''} at ${x.md} ${casing.unit}`).join('; ')}`);
    if (s.inside) remarks.push(`Starts at ${s.from} ${unit} inside the ${s.inside.existing ? 'existing ' : ''}${D.sizeLabel(s.inside.size)} ${s.inside.name || 'casing'}${s.inside.weight ? ` ${s.inside.weight} ppf` : ''}${s.inside.grade ? ` ${s.inside.grade}` : ''}`);
    if (s.completion) remarks.push(`Completion ${D.sizeLabel(s.completion)}`);
    if (minMw !== null && maxMw !== null && minMw !== maxMw) remarks.push(`Mud weight ${minMw}-${maxMw} ${tops.mwUnit} over the section (formation tops)`);
    if (s.inferred) remarks.push(s.inferred);
    return {
      phase_no: i + 1,
      hole_section: D.clean(`${s.size ? `${D.sizeLabel(s.size)} hole` : `Section ${i + 1}`}${title ? `, ${title}` : ''}`),
      hole_size: s.size || null,
      start: s.from,
      td: s.to,
      casing_size: c ? c.size : null,
      mud_system: mt,
      mud_weight: maxMw,
      mud_weight_min: minMw,
      existing: !!(c && c.existing),
      formations: inSec.filter((f) => !/^td\b|^td \(|^landing point|^total depth/i.test(f.name)).map((f) => f.name).join('; ') || null,
      remarks: remarks.join('. ') || null,
      _warning: s.inferred || null,
    };
  });
  if (!rows.length && !tops) return null;
  return {
    kind: 'pddp',
    label,
    unit,
    mwUnit: tops ? tops.mwUnit : 'ppg',
    sections: rows,
    formations: tops ? formationRows(tops, unit) : [],
    notes: [
      ...notes,
      ...(casing ? [`Casing programme: ${casing.rows.length} strings (${casing.source}).`] : ['No casing programme table found.']),
      ...(tops ? [`Formation tops: ${tops.rows.length} formations (${tops.source.join(', ')}).`] : ['No formation tops table found.']),
      ...(holes && !holes.hasDepths ? [`Hole sizes listed: ${holes.rows.map((r) => D.sizeLabel(r.size)).join(', ')}.`] : []),
    ],
  };
}

function formationRows(tops, unit) {
  return tops.rows.map((f, i) => {
    const next = tops.rows.slice(i + 1).find((x) => x.md > f.md);
    return {
      name: f.name,
      top: round(toUnit(f.md, tops.unit, unit)),
      base: next ? round(toUnit(next.md, tops.unit, unit)) : null,
      tvd: f.tvd !== null ? round(toUnit(f.tvd, tops.unit, unit)) : null,
      lithology: f.lithology,
      mw: f.mw.map((w) => (w.min === w.max ? `${w.min}` : `${w.min ?? ''}-${w.max ?? ''}`)).join(' / ') || null,
      mud_type: f.mud_type,
    };
  }).filter((f) => !/^td\b|^td \(|^landing point|^total depth/i.test(f.name));
}

// "Mud type | from | to" table where the limits are formation names or depths; the type may sit after a label cell.
function mudTypeIntervals(doc, tops, unit) {
  const at = (v) => {
    const n = D.parseNum(firstToken(v));
    if (n !== null) return n;
    if (/surface/i.test(v)) return 0;
    const f = tops && tops.rows.find((x) => x.name.toLowerCase().startsWith(String(v).toLowerCase().trim()));
    return f ? round(toUnit(f.md, tops.unit, unit)) : null;
  };
  const out = [];
  for (const b of doc.blocks) {
    b.lines.forEach((l, i) => {
      const t = l.cells.map((c) => c.text.toLowerCase());
      if (!(t.length >= 3 && /mud type/.test(t[0]) && t.includes('from') && t.includes('to'))) return;
      for (const n of b.lines.slice(i + 1, i + 6)) {
        const c = n.cells.map((x) => x.text);
        if (c.length < 3) break;
        const [type, from, to] = c.slice(-3);
        const r = { type: D.clean(type), from: at(from), to: at(to) };
        if (r.from === null || r.to === null) break;
        out.push(r);
      }
    });
  }
  return out;
}

// ---------- mud programme ----------
// Property names in a properties table header → field, with the range kind.
const PROPS = [
  { key: 'mw', re: /^(mw|mud ?weight|density)\b/i },
  { key: 'pv', re: /^pv\b|plastic visc/i },
  { key: 'yp', re: /^yp\b|yield point/i },
  { key: 'gels', re: /^gels?\b|gel strength/i },
  { key: 'api_fl', re: /api ?fl|api filtrate|fluid loss/i, not: /hthp/i },
  { key: 'hthp_fl', re: /hthp/i },
  { key: 'es', re: /(^|\s)es\b|electrical stab|emulsion stab/i },
  { key: 'owr', re: /o\/?w ?r|oil ?\/ ?water|owr/i },
  { key: 'calcium', re: /calcium|^ca\b/i },
  { key: 'chloride', re: /chloride|^cl\b/i },
  { key: 'ph', re: /^ph\b/i },
  { key: 'mbt', re: /mbt/i },
  { key: 'lgs', re: /lgs/i },
  { key: 'hardness', re: /hardness/i },
  { key: 'solids', re: /total solids|^solids/i },
  { key: 'wps', re: /wps|water phase salinity/i },
  { key: 'excess_lime', re: /excess lime|ex\.? ?lime|^lime/i },
  { key: 'rpm6', re: /^6 ?rpm/i },
];
const PROP_TABLE = {
  cols: PROPS.map((p) => ({ ...p, required: p.key === 'mw' })),
  minCols: 3,
  single: true,
  isRow: () => true,
  stop: /^(products|product|solids control|volume|contingency|recommended)/i,
};
const SUMMARY_TABLE = {
  cols: [
    { key: 'from', re: /^from/i, required: true },
    { key: 'to', re: /^to\b/i, required: true },
    { key: 'tvd', re: /tvd/i },
    { key: 'casing', re: /casing/i },
  ],
  minCols: 2,
  isRow: (v) => D.parseNum(firstToken(String(v.to || '').replace(/,/g, ''))) !== null,
  stop: /^lithology/i,
};
const HEADING = /^(\d+(?:\s?\d\/\d)?[½¼¾⅛⅜⅝⅞]?)\s*["”]\s*hole (?:interval|section)\s*[-–:]?\s*(.*)$/i;

function extractMudProgramme(doc) {
  const text = D.docText(doc);
  const fallback = documentDepthUnit(text);
  // Split the document at each interval heading.
  const parts = [];
  for (const b of doc.blocks) {
    b.lines.forEach((l, i) => {
      const t = l.cells.map((c) => c.text).join(' ');
      const m = t.match(HEADING);
      if (m) parts.push({ block: b, line: i, size: D.parseSize(`${m[1]}"`), system: D.clean(m[2]) || null, title: D.clean(t) });
    });
  }
  if (!parts.length) return null;
  // An interval over two or more pages repeats its heading on each: one interval, several pages.
  const groups = [];
  for (const p of parts) {
    const last = groups[groups.length - 1];
    if (last && last.title === p.title) last.pages.push(p); else groups.push({ title: p.title, pages: [p] });
  }
  const rows = [];
  const notes = [];
  groups.forEach((grp, n) => {
    const own = grp.pages.map((p) => (p.line ? p.block.lines.slice(p.line) : p.block.lines));
    if (own.some(Pages.isTemplatePage)) {
      rows.push(templateInterval(grp, Pages.readIntervalPages(own), fallback, notes));
      return;
    }
    const p = grp.pages[0];
    const next = groups[n + 1] && groups[n + 1].pages[0];
    // The interval's own lines: from its heading to the next heading (possibly over several pages).
    const blocks = [];
    const startB = doc.blocks.indexOf(p.block);
    for (let bi = startB; bi < doc.blocks.length; bi++) {
      const b = doc.blocks[bi];
      const from = bi === startB ? p.line : 0;
      const to = next && next.block === b ? next.line : b.lines.length;
      blocks.push({ ...b, lines: b.lines.slice(from, to) });
      if (next && next.block === b) break;
    }
    const sub = { kind: doc.kind, blocks };
    const summary = (D.findTables(sub, SUMMARY_TABLE)[0] || {}).rows?.[0] || {};
    const sUnit = D.unitIn(`${summary.from || ''} ${summary.to || ''}`, 'depth') || fallback;
    const props = D.findTables(sub, PROP_TABLE)[0];
    const v = props ? props.rows[0] : {};
    const units = props ? unitsUnder(props, sub) : {};
    const mw = D.parseRange(D.clean(v.mw || '').replace(/(\d)\s*-\s+(\d)/g, '$1-$2'));
    const gels = parseGels(v.gels);
    const rec = {
      hole_section: `${D.sizeLabel(p.size)} hole`,
      mud_system: p.system,
      start: D.parseNum(firstToken(String(summary.from || '').replace(/,/g, ''))),
      end: D.parseNum(firstToken(String(summary.to || '').replace(/,/g, ''))),
      depthUnit: sUnit,
      mw_min: mw ? mw.min ?? mw.max : null,
      mw_max: mw ? mw.max ?? mw.min : null,
      mwUnit: D.unitIn(units.mw || '', 'mud_weight') || 'ppg',
      pv: cleanProp(v.pv), yp: cleanProp(v.yp), gel10s: gels.s, gel10m: gels.m,
      api_fl: cleanProp(v.api_fl), hthp_fl: cleanProp(v.hthp_fl), es: cleanProp(v.es), owr: v.owr ? (D.clean(v.owr).match(/\d+\s*[/:]\s*\d+/) || [D.clean(v.owr)])[0].replace(/\s+/g, '') : null,
      calcium: cleanProp(v.calcium), chloride: cleanProp(v.chloride), solids: cleanProp(v.solids),
      guidelines: ['ph', 'mbt', 'lgs', 'hardness', 'excess_lime', 'wps', 'rpm6'].filter((k) => v[k]).map((k) => `${{ ph: 'pH', mbt: 'MBT', lgs: 'LGS', hardness: 'Total hardness', excess_lime: 'Excess lime', wps: 'WPS', rpm6: '6 RPM' }[k]} ${D.clean(v[k]).replace(/(\d)-\s+(\d)/g, '$1-$2')}${units[k] && ['mbt', 'hardness', 'excess_lime', 'wps'].includes(k) ? ` ${units[k]}` : ''}`).join('; ') || null,
      casing: summary.casing ? D.parseSize(summary.casing) : null,
      _warnings: [],
    };
    // A fluid-loss limit written high to low ("3.0-1.8") tightens through the interval: the limit to start
    // with is the higher value; the full text is kept in the guidelines.
    for (const k of ['api_fl', 'hthp_fl']) {
      const m = String(rec[k] || '').match(/^([\d.]+)-([\d.]+)$/);
      if (m && Number(m[1]) > Number(m[2])) {
        rec[k] = `<${m[1]}`;
        rec.guidelines = [rec.guidelines, `${k === 'api_fl' ? 'API' : 'HTHP'} fluid loss ${m[1]} reducing to ${m[2]} mL through the interval`].filter(Boolean).join('; ');
      }
    }
    if (!props) rec._warnings.push('No properties table found for this interval');
    rows.push(rec);
    notes.push(`${p.title}: ${props ? `${Object.keys(props.header).length} properties` : 'no properties table'} (${p.block.name}).`);
  });
  return { kind: 'mudprog', intervals: rows, notes };
}

// An interval read with the per-page layout reader: every table on its pages.
const kNum = (t) => String(t || '').replace(/(\d+(?:\.\d+)?)\s*k\b/gi, (m, v) => String(Math.round(Number(v) * 1000)));
function templateInterval(grp, x, fallback, notes) {
  const p = grp.pages[0];
  const s = x.summary || {};
  const props = x.properties || { values: {}, units: {}, names: {} };
  const v = props.values;
  const unit = s.unit || (x.lithology && x.lithology.unit) || fallback;
  const mw = D.parseRange(D.clean(v.mw || '').replace(/(\d)\s*-\s*(\d)/g, '$1-$2'));
  const gels = parseGels(v.gels);
  const range = (k) => { const c = cleanProp(kNum(v[k])); return c; };
  // Words after the value ("<10 Sadi from top") are conditions kept with the guidelines.
  const extraText = Object.entries(v).filter(([k, t]) => t && !['gels', 'owr', 'mw'].includes(k) && cleanProp(kNum(t)) && cleanProp(kNum(t)) !== 'N/C'
    && D.clean(kNum(t)).replace(/\s+/g, '').length > cleanProp(kNum(t)).length + 1).map(([k, t]) => `${props.names[k] || k} ${D.clean(t)}`);
  const lists = x.plan || [];
  const main = lists.find((l) => /treatment plan/i.test(l.title)) || lists[0];
  const others = lists.filter((l) => l !== main);
  const pr = x.products || {};
  const cur = pr.currency || null;
  const rec = {
    hole_section: `${D.sizeLabel(p.size)} hole`,
    mud_system: p.system,
    start: s.from ?? null, end: s.to ?? null, depthUnit: unit,
    tvd: s.tvd ?? null, max_inc: s.max_inc ?? null,
    casing_size: s.casing_size ? D.sizeLabel(s.casing_size) : s.casing || null,
    mw_min: mw ? mw.min ?? mw.max : null, mw_max: mw ? mw.max ?? mw.min : null,
    mwUnit: D.unitIn(props.units.mw || '', 'mud_weight') || 'ppg',
    pv: range('pv'), yp: range('yp'), gel10s: gels.s, gel10m: gels.m, fv: range('fv'),
    api_fl: range('api_fl'), hthp_fl: range('hthp_fl'), es: range('es'),
    owr: v.owr ? (D.clean(v.owr).match(/\d+\s*[/:]\s*\d+/) || [D.clean(v.owr)])[0].replace(/\s+/g, '') : null,
    calcium: range('calcium'), chloride: range('chloride'), solids: range('solids'),
    mbt: range('mbt'), ph: range('ph'), lgs: range('lgs'), wps: range('wps'), excess_lime: range('excess_lime'), kcl: range('kcl'),
    units: props.units,
    guidelines: [
      ...extraText,
      ...['hardness', 'sand', 'rpm6'].filter((k) => v[k]).map((k) => `${props.names[k]} ${D.clean(v[k])}${props.units[k] ? ` ${props.units[k]}` : ''}`),
      ...others.flatMap((l) => [`${l.title}:`, ...l.items]),
    ].join('\n') || null,
    recommended: main ? main.items.join('\n') : null,
    contingency: (x.contingency || []).map((c) => `${c.product}${c.conc_ppb ? ` ${c.conc_ppb} ppb` : ''}${c.unit_size ? ` (${c.unit_size})` : ''}${c.function ? `: ${c.function}` : ''}`).join('\n') || null,
    risks: x.lithology ? x.lithology.risks.join('\n') || null : null,
    mitigations: x.lithology ? x.lithology.mitigations.join('\n') || null : null,
    products: pr.products && pr.products.length ? { currency: cur, items: pr.products, total_cost: pr.total_products_cost } : null,
    details: {
      pages: grp.pages.map((q) => q.block.name),
      summary: s,
      lithology: x.lithology ? { unit: x.lithology.unit, tops: x.lithology.tops } : null,
      properties_as_written: Object.fromEntries(Object.entries(v).map(([k, t]) => [props.names[k] || k, `${t}${props.units[k] ? ` ${props.units[k]}` : ''}`])),
      volume_bbl: pr.volume || null, solids_control: pr.solids_control || null, screens: pr.screens || [],
      transfers: pr.transfers || [], transfer_cost: pr.transfer_cost ?? null, kill_mud_cost: pr.kill_mud_cost ?? null,
      offset_challenges: pr.offset_challenges || [], contingency: x.contingency || [], costs: x.costs || null, currency: cur,
      plan: lists,
    },
    _warnings: [],
  };
  // A fluid-loss limit written high to low ("3.0-1.8") tightens through the interval (see above).
  for (const k of ['api_fl', 'hthp_fl']) {
    const m = String(rec[k] || '').match(/^([\d.]+)-([\d.]+)$/);
    if (m && Number(m[1]) > Number(m[2])) { rec[k] = `<${m[1]}`; rec.guidelines = [rec.guidelines, `${k === 'api_fl' ? 'API' : 'HTHP'} fluid loss ${m[1]} reducing to ${m[2]} mL through the interval`].filter(Boolean).join('\n'); }
  }
  const missing = (x.lithology ? x.lithology.tops : []).filter((t) => t.md === null).map((t) => t.name);
  const bits = [
    `${Object.keys(v).length} properties`,
    x.lithology ? `${x.lithology.tops.length} formation tops, ${x.lithology.risks.length} risks` : null,
    pr.products ? `${pr.products.length} products${pr.total_products_cost !== null && pr.total_products_cost !== undefined ? ` (${pr.total_products_cost.toLocaleString('en-US')} ${cur || ''})`.replace(' )', ')') : ''}` : null,
    x.contingency && x.contingency.length ? `${x.contingency.length} contingency chemicals` : null,
    main ? `${main.items.length} treatment instructions` : null,
  ].filter(Boolean);
  notes.push(`${grp.title}: ${bits.join(', ')} (${grp.pages.map((q) => q.block.name).join(', ')}).${missing.length ? ` No MD given for ${missing.join(', ')} ("###" in the document).` : ''}`);
  if (/qt\/sec/i.test(props.units.fv || '')) rec.fvNote = true;
  return rec;
}

// Unit row under a properties header: the line right below the header, read in the same columns.
function unitsUnder(table) {
  const out = {};
  for (const [k, h] of Object.entries(table.header)) {
    const m = h.match(/\b(ppg|sg|pcf|cp|lb\/100ft2|lb\/100 ?ft²|ml|mg\/l|ppb|%|v|volts|rpm)\b/i);
    if (m) out[k] = m[1];
  }
  return out;
}
const NOLIMIT = /^(alap|n\/?c|n\/?a|nc|no control|-+|–|—|as low as possible|monitor|report)$/i;
function cleanProp(v) {
  if (!v) return null;
  const t = D.clean(v).replace(/(\d)\s*-\s+(\d)/g, '$1-$2').replace(/\s*(cc|ml|cp|ppg|ppb|mg\/l|%)$/i, '');
  if (NOLIMIT.test(t)) return 'N/C';
  const m = t.match(/^(?:<=|>=|[<>≤≥])?\s*-?\d[\d,.]*(?:\s*(?:-|–|to)\s*-?\d[\d,.]*)?/);
  return m ? m[0].replace(/,/g, '').replace(/\s+/g, '') : null;
}
// "7/10" (10 s / 10 min), "5-8/10-15", "8-12" (10 s only).
// Two values one under the other: "7/10" over "10/15" (10 s 7-10, 10 min 10-15) or "8-20" over "12-30" (10 s, 10 min).
function parseGels(v) {
  if (!v) return { s: null, m: null };
  const t = D.clean(v);
  const pairs = [...t.matchAll(/([\d.]+)\s*\/\s*([\d.]+)/g)];
  if (pairs.length >= 2) return { s: `${pairs[0][1]}-${pairs[1][1]}`, m: `${pairs[0][2]}-${pairs[1][2]}` };
  if (pairs.length === 1 && !/\d\s*-\s*\d/.test(t)) return { s: pairs[0][1], m: pairs[0][2] };
  const m = t.match(/^([\d.]+(?:\s*-\s*[\d.]+)?)\s*\/\s*([\d.]+(?:\s*-\s*[\d.]+)?)/);
  if (m) return { s: m[1].replace(/\s+/g, ''), m: m[2].replace(/\s+/g, '') };
  const ranges = [...t.matchAll(/[\d.]+\s*-\s*[\d.]+/g)].map((x) => x[0].replace(/\s+/g, ''));
  if (ranges.length >= 2) return { s: ranges[0], m: ranges[1] };
  return { s: cleanProp(t), m: null };
}

// ---------- rows for the import wizard ----------
// Each extraction becomes a sheet whose headers are the module's field labels with units, so the usual
// mapping, unit conversion, validation and correction steps apply unchanged.
function pddpSheet(x) {
  const u = x.unit; const mwU = x.mwUnit;
  const headers = ['Phase Number', 'Hole Section', 'Hole Size (in)', `Planned Section Start Depth (${u})`, `Planned Section TD (${u})`, 'Planned Casing Size (in)', 'Planned Mud System', `Planned Mud Weight (${mwU})`, 'Formations', 'Planned Remarks'];
  const rows = x.sections.map((s) => [s.phase_no, s.hole_section, s.hole_size, s.start, s.td, s.casing_size, s.mud_system, s.mud_weight, s.formations, s.remarks]);
  return { name: 'Read from document: hole sections', rows: [headers, ...rows], extracted: true };
}
function formationSheet(x) {
  const u = x.unit;
  const headers = ['Formation Name', `Formation Top (${u})`, `Formation Base (${u})`, 'Lithology', 'Expected Mud System', 'Operational Remarks'];
  const rows = x.formations.map((f) => [f.name, f.top, f.base, f.lithology, f.mud_type,
    [f.tvd !== null && f.tvd !== undefined ? `Top TVD ${f.tvd} ${u}` : '', f.mw ? `planned mud weight ${f.mw} ${x.mwUnit || 'ppg'}` : ''].filter(Boolean).join('; ') || null]);
  return { name: 'Read from document: formation tops', rows: [headers, ...rows], extracted: true };
}
function mudprogSheet(x) {
  // Each interval keeps its own depth unit; convert to the first one so one column unit applies.
  const u = (x.intervals.find((r) => r.depthUnit) || {}).depthUnit || 'ft';
  const mwU = (x.intervals[0] || {}).mwUnit || 'ppg';
  const headers = ['Hole Section', 'Mud System', `From Depth (${u})`, `To Depth (${u})`, `Mud Weight Minimum (${mwU})`, `Mud Weight Maximum (${mwU})`,
    'PV (cP)', 'YP (lb/100ft2)', 'Gel Strength 10 s (lb/100ft2)', 'Gel Strength 10 min (lb/100ft2)', 'API Fluid Loss (mL)', 'HTHP Fluid Loss (mL)',
    'Electrical Stability (V)', 'Oil/Water Ratio', 'Calcium (mg/L)', 'Chloride (mg/L)', 'Total Solids (%)', 'Operational Guidelines'];
  const cv = (v, from) => round(toUnit(v, from, u));
  const rows = x.intervals.map((r) => [r.hole_section, r.mud_system, cv(r.start, r.depthUnit), cv(r.end, r.depthUnit), r.mw_min, r.mw_max, r.pv, r.yp, r.gel10s, r.gel10m,
    r.api_fl, r.hthp_fl, r.es, r.owr, r.calcium, r.chloride, r.solids, r.guidelines]);
  // Documents laid out per interval page give more: TVD, inclination, casing, WBM / OBM properties,
  // treatments, contingency chemicals, risks and mitigations, plus tables kept with each interval.
  const full = x.intervals.some((r) => r.details);
  const sheet = { name: 'Read from document: mud programme intervals', rows: [headers, ...rows], extracted: true };
  if (!full) return sheet;
  const unitOf = (k, dflt) => x.intervals.map((r) => (r.units || {})[k]).find(Boolean) || dflt;
  const pct = (t) => (/%/.test(t || '') ? '%' : '%');
  headers.push(`TVD (${u})`, 'Max Inclination', 'Casing Size', 'Funnel Viscosity (s/qt)', `MBT (${unitOf('mbt', 'ppb')})`, 'pH', `LGS (${pct(unitOf('lgs'))})`,
    `Water Phase Salinity (${/ppm/i.test(unitOf('wps', '')) ? 'ppm' : 'mg/L'})`, `Excess Lime (${unitOf('excess_lime', 'ppb')})`, `KCl (${pct(unitOf('kcl'))})`,
    'Recommended Chemical Treatments', 'Contingency Treatments', 'Potential Risks', 'Mitigations');
  x.intervals.forEach((r, i) => rows[i].push(cv(r.tvd, r.depthUnit), r.max_inc, r.casing_size, r.fv, r.mbt, r.ph, r.lgs, r.wps, r.excess_lime, r.kcl,
    r.recommended, r.contingency, r.risks, r.mitigations));
  sheet.rows = [headers, ...rows];
  // Sheet row index (header is row 0) → tables kept with that interval.
  sheet.intervalDetails = Object.fromEntries(x.intervals.map((r, i) => [i + 1, r.details ? { products: r.products, details: r.details } : null]).filter(([, d]) => d));
  return sheet;
}

// ---------- entry points used by the import specs ----------
const FT = 0.3048;
const toM = (v, unit) => (v === null || v === undefined ? null : unit === 'ft' ? Math.round(v * FT * 1000) / 1000 : v);

// Formation tops in the stored form used by "Extract from PDDP" (canonical metres).
function formationsPayload(x, source) {
  if (!x || !x.formations || !x.formations.length) return null;
  return {
    sheet: source,
    source: `Formation tops table in the PDDP (${source})`,
    rows: x.formations.map((f) => ({
      name: f.name, top_md_m: toM(f.top, x.unit), base_md_m: toM(f.base, x.unit), lithology_text: f.lithology || null,
      expected_mud_system: f.mud_type || null, remarks: f.mw ? `Planned mud weight ${f.mw} ${x.mwUnit}` : null,
    })),
  };
}

function pddpForImport(doc) {
  const results = extractPddp(doc);
  const sheets = results.filter((x) => x.sections.length).map((x) => {
    const sh = pddpSheet(x);
    if (x.label) sh.name = `${sh.name} (${x.label})`;
    sh.formations = formationsPayload(x, x.notes.find((n) => /^Formation tops/.test(n)) ? (x.notes.find((n) => /^Formation tops/.test(n)).match(/\(([^)]*)\)/) || [])[1] || 'document' : 'document');
    return sh;
  });
  return { sheets, notes: results.flatMap((x) => (x.label ? x.notes.map((n) => `${x.label}: ${n}`) : x.notes)) };
}

function formationsForImport(doc) {
  const results = extractPddp(doc);
  const bestX = results.reduce((a, b) => (!a || b.formations.length > a.formations.length ? b : a), null);
  if (bestX && bestX.formations.length && bestX.formations.every((f) => f.top !== null)) {
    const sh = formationSheet(bestX);
    return { sheets: [sh], notes: bestX.notes.filter((n) => /^Formation tops/.test(n)) };
  }
  // A mud programme lists lithology tops per interval: use them when there is no formation tops table.
  const tops = formationTops(doc, documentDepthUnit(D.docText(doc)));
  if (tops && tops.rows.length) {
    const x = { unit: tops.unit, formations: formationRows(tops, tops.unit) };
    return { sheets: [formationSheet(x)], notes: [`Formation tops: ${tops.rows.length} formations (${tops.source.join(', ')}).`] };
  }
  return { sheets: [], notes: ['No formation tops table found.'] };
}

// A drilling programme without a mud programme still gives the mud system and the mud weight window of
// each hole section (from its formation tops table): offered as the mud programme intervals, to be checked.
function mudprogFromPddp(doc) {
  const results = extractPddp(doc);
  const x = results.find((r) => r.sections.some((s) => s.mud_system && s.mud_weight !== null));
  if (!x) return null;
  const intervals = x.sections.filter((s) => s.mud_system && s.mud_weight !== null).map((s) => {
    const owr = (s.mud_system.match(/\b(\d{2})\s*[:/]\s*(\d{2})\b/) || []);
    return {
      hole_section: s.hole_section, mud_system: s.mud_system, start: s.start, end: s.td, depthUnit: x.unit, mwUnit: x.mwUnit,
      mw_min: s.mud_weight_min ?? s.mud_weight, mw_max: s.mud_weight, owr: owr.length ? `${owr[1]}:${owr[2]}` : null,
      guidelines: 'Mud system and mud weight window from the formation tops table of the drilling programme.',
    };
  });
  return intervals.length ? { intervals, notes: [`No mud programme tables in the document: ${intervals.length} intervals made from the hole sections and the mud weights in the formation tops table. Add the other properties (PV, YP, fluid loss…) from the mud programme when it is issued.`] } : null;
}

function mudprogForImport(doc) {
  let x = extractMudProgramme(doc);
  if (!x || !x.intervals.length) x = mudprogFromPddp(doc);
  if (!x || !x.intervals.length) return { sheets: [], notes: ['No hole interval headings (for example 12¼" Hole Interval - OBM) found.'] };
  const notes = [...x.notes];
  if (x.intervals.some((r) => r.fvNote)) notes.push('Funnel viscosity is headed "qt/sec" in the document; the values are seconds per quart (s/qt) and are read as such.');
  return { sheets: [mudprogSheet(x)], notes };
}

module.exports = { pddpForImport, formationsForImport, mudprogForImport, PROP_TABLE, CASING_TABLE, FORMATION_TABLE, HOLE_TABLE, extractPddp, extractMudProgramme, pddpSheet, formationSheet, mudprogSheet, formationTops, casingProgramme, holeSizes, documentDepthUnit };
