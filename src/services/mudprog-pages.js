'use strict';
// Reader for mud programmes laid out one hole interval per page pair, as fluids companies issue them:
// "Interval Summary", "Lithology (Top)" with risks and mitigations, "Interval Drilling Fluids Properties"
// (property names, a units row, then values that may wrap over two or three lines), "Products
// Concentrations" with a "Volume Summary" beside it, fluid transfers, kill mud, shaker screens,
// "Contingency Chemicals" in two halves, the section cost footer and the "Recommended Fluid Treatment
// Plan". Every table is found by its heading and its columns by their header positions, so the reader
// does not depend on page coordinates. Values are kept as written; units are read from the document.
const D = require('./document');

const T = (l) => l.cells.map((c) => c.text).join(' ');
const ctr = (c) => (c.x0 + c.x1) / 2;
const num = (s) => {
  const t = D.clean(s).replace(/,/g, '').replace(/^\((.*)\)$/, '-$1');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};
const findLine = (lines, re, from = 0, to = lines.length) => {
  for (let i = from; i < Math.min(to, lines.length); i++) if (re.test(T(lines[i]))) return i;
  return -1;
};
// The header column a value belongs to: the one it overlaps most, otherwise the nearest by its edges or
// centre (numbers are right-aligned under their header, text is left-aligned).
function columnOf(cols, cell) {
  let best = null; let bd = Infinity;
  for (const c of cols) {
    const ov = Math.min(c.x1, cell.x1) - Math.max(c.x0, cell.x0);
    const edge = num(cell.text) !== null ? Math.abs(c.x1 - cell.x1) : Math.abs(c.x0 - cell.x0);
    const d = ov > 0 ? -ov : Math.min(Math.abs(ctr(c) - ctr(cell)), edge);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}
// Text pieces of one cell written over several lines ("220K-" over "240K", "6-15/" over "8-25").
const joinPieces = (parts) => parts.reduce((a, p) => (!a ? p : /[-/–]$/.test(a) ? a + p : `${a} ${p}`), '');
// Header cells over one or two lines, merged where they overlap ("Oil/Water" over "Ratio").
function mergeHeader(lines) {
  const cells = lines.flatMap((l) => l.cells.map((c) => ({ ...c })));
  const out = [];
  for (const c of cells) {
    const hit = out.find((o) => Math.min(o.x1, c.x1) - Math.max(o.x0, c.x0) > 0);
    if (hit) { hit.text = `${hit.text} ${c.text}`; hit.x0 = Math.min(hit.x0, c.x0); hit.x1 = Math.max(hit.x1, c.x1); } else out.push(c);
  }
  return out.sort((a, b) => a.x0 - b.x0);
}
const UNIT_CELL = /^(ppg|sg|pcf|cp|lb\/100 ?ft2|lb\/100 ?ft²|ppm|ppb|mg\/l|ml|cc|volts?|v|%|%\s*v\/v|%\s*by ?wt|%\s*w\/w|qt\/sec|sec\/qt|s\/qt|sec|kg\/m3)$/i;
const isUnitLine = (l) => l.cells.length >= 2 && l.cells.filter((c) => UNIT_CELL.test(D.clean(c.text))).length >= Math.ceil(l.cells.length * 0.6);

// ---------- sections ----------
function intervalSummary(lines) {
  // Under an "Interval Summary" heading, or the first From / To header near the top of the page.
  let i = findLine(lines, /^interval summary$/i);
  if (i < 0) i = findLine(lines, /^from\b.*\bto\b/i, 0, 12) - 1;
  if (i < -1) return null;
  const h = lines.slice(i + 1, i + 4).findIndex((l) => /\bfrom\b/i.test(T(l)) && /\bto\b/i.test(T(l)));
  if (h < 0) return null;
  const head = lines[i + 1 + h]; const vals = lines[i + 2 + h];
  if (!vals) return null;
  const cols = head.cells.map((c) => ({ ...c, key: /^from/i.test(c.text) ? 'from' : /^to\b/i.test(c.text) ? 'to' : /tvd/i.test(c.text) ? 'tvd' : /footage|length/i.test(c.text) ? 'footage' : /incl/i.test(c.text) ? 'max_inc' : /casing/i.test(c.text) ? 'casing' : c.text }));
  const out = {};
  for (const c of vals.cells) { const col = columnOf(cols, c); if (col) out[col.key] = joinPieces([out[col.key], D.clean(c.text)].filter(Boolean)); }
  const unit = D.unitIn(`${out.from || ''} ${out.to || ''} ${head.cells.map((c) => c.text).join(' ')}`, 'depth');
  const n = (k) => num(String(out[k] || '').replace(/\s*(ft|m|°|deg)\s*$/i, ''));
  return { from: n('from'), to: n('to'), tvd: n('tvd'), footage: n('footage'), max_inc: n('max_inc'), casing: out.casing ? D.clean(out.casing) : null, casing_size: out.casing ? D.parseSize(out.casing) : null, unit };
}

// Risks and mitigations wrap over lines: a line starting in lower case continues the one above; a
// bullet (".", "•", "-") or a capital starts another. Joined text is then split into sentences.
function listItems(lines) {
  const items = [];
  for (const raw of lines) {
    const t = D.clean(raw);
    if (!t) continue;
    if (items.length && /^[a-z(]/.test(t)) items[items.length - 1] += ` ${t}`;
    else items.push(t);
  }
  return items.flatMap((it) => it.split(/(?<=\.)\s+(?=[.•\-–]?\s*[A-Z])/))
    .map((x) => x.replace(/^[.•\-–]\s*/, '').trim()).filter((x) => x && x !== '.');
}
function lithology(lines, end) {
  const i = findLine(lines, /^lithology/i, 0, end);
  if (i < 0) return null;
  const head = lines[i].cells;
  const md = head.find((c) => /^md\b/i.test(c.text)); const tvd = head.find((c) => /^tvd\b/i.test(c.text));
  const risk = head.find((c) => /risk|hazard/i.test(c.text)); const mit = head.find((c) => /mitigation/i.test(c.text));
  if (!md || !risk) return null;
  const unit = D.unitIn(md.text, 'depth');
  // Risk text starts left of its header (headers are centred over wide columns): split the two text
  // columns between the end of the risk header and the start of the mitigation header.
  const riskFrom = (tvd || md).x1 + 4;
  const mitFrom = mit ? mit.x0 - 0.6 * (mit.x0 - risk.x1) : Infinity;
  const tops = []; const risks = []; const mitText = [];
  for (let r = i + 1; r < end; r++) {
    const cells = lines[r].cells;
    const left = cells.filter((c) => c.x0 < riskFrom);
    const rk = cells.filter((c) => c.x0 >= riskFrom && c.x0 < mitFrom).map((c) => D.clean(c.text));
    const mt = cells.filter((c) => c.x0 >= mitFrom).map((c) => D.clean(c.text));
    if (left.length) {
      const named = left.filter((c) => c.x1 < md.x0 - 2);
      const mdCell = left.find((c) => c.x1 >= md.x0 - 2 && (!tvd || c.x0 < tvd.x0 - 2));
      const tvdCell = tvd ? left.find((c) => c.x0 >= tvd.x0 - 6) : null;
      const val = (c) => (!c || /^#+$/.test(D.clean(c.text)) ? null : num(c.text));
      tops.push({ name: named[0] ? D.clean(named[0].text) : null, lithology: named[1] ? D.clean(named.slice(1).map((c) => c.text).join(' ')) : null, md: val(mdCell), tvd: val(tvdCell) });
    }
    if (rk.length) risks.push(rk.join(' '));
    if (mt.length) mitText.push(mt.join(' '));
  }
  return { unit, tops: tops.filter((t) => t.name), risks: listItems(risks), mitigations: listItems(mitText) };
}

const PROP_KEYS = [
  ['mw', /^(mw|mud ?weight|density)\b/i], ['pv', /^pv\b|plastic visc/i], ['fv', /^fv\b|funnel/i], ['yp', /^yp\b|yield point/i],
  ['wps', /wps|water phase salinity/i], ['gels', /^gels?\b/i], ['excess_lime', /ex\.? ?lime|excess lime|lime ex/i], ['api_fl', /api ?fl/i],
  ['hthp_fl', /hthp|hpht/i], ['es', /^es\b|electrical stab/i], ['owr', /oil ?\/ ?water|o\/w|owr/i], ['lgs', /lgs/i], ['mbt', /mbt/i],
  ['ph', /^ph\b/i], ['calcium', /calcium|^ca\b/i], ['chloride', /chloride|^cl\b/i], ['kcl', /kcl/i], ['hardness', /hardness/i],
  ['solids', /total solids|^solids/i], ['sand', /sand/i], ['rpm6', /6 ?rpm/i],
];
// The properties header: the units row with property names on the one to three lines above it (the
// section heading is sometimes missing from the page text).
const isPropName = (t) => PROP_KEYS.some(([, re]) => re.test(D.clean(t).replace(/:\s*$/, '')));
function propertiesHeader(lines) {
  for (let u = 1; u < lines.length; u++) {
    if (!isUnitLine(lines[u])) continue;
    let top = u;
    while (top - 1 >= 0 && u - (top - 1) <= 3 && lines[top - 1].cells.every((c) => D.clean(c.text).length <= 20)) top--;
    const names = lines.slice(top, u).flatMap((l) => l.cells).filter((c) => isPropName(c.text)).length;
    if (names >= 3) return { top, u };
  }
  return null;
}
function propertiesStart(lines) {
  const h = propertiesHeader(lines);
  const i = findLine(lines, /drilling fluids? properties\s*$/i);
  return i >= 0 ? i : h ? h.top : -1;
}
function properties(lines) {
  const h = propertiesHeader(lines);
  if (!h) return null;
  const u = h.u;
  const cols = mergeHeader(lines.slice(h.top, u)).map((c) => {
    const name = D.clean(c.text).replace(/:\s*/g, ' ').trim();
    const k = PROP_KEYS.find(([, re]) => re.test(name));
    return { ...c, name, key: k ? k[0] : name.toLowerCase() };
  });
  const units = {};
  for (const c of lines[u].cells) { const col = columnOf(cols, c); if (col) units[col.key] = D.clean(c.text); }
  let end = findLine(lines, /^(products concentrations|recommended fluid treatment|products?\b|charts)/i, u + 1);
  if (end < 0) end = Math.min(lines.length, u + 6);
  const pieces = {};
  for (let r = u + 1; r < end; r++) {
    for (const c of lines[r].cells) { const col = columnOf(cols, c); if (col) (pieces[col.key] = pieces[col.key] || []).push(D.clean(c.text)); }
  }
  const values = Object.fromEntries(Object.entries(pieces).map(([k, p]) => [k, joinPieces(p)]));
  return { values, units, names: Object.fromEntries(cols.map((c) => [c.key, c.name])) };
}

// Products table on the left, Volume Summary / solids control / shaker screens on the right.
function productsAndVolumes(lines) {
  const i = findLine(lines, /products concentrations/i);
  if (i < 0) return null;
  const hdrEnd = lines.findIndex((l, k) => k > i && k < i + 6 && /new mud|maint/i.test(T(l)));
  if (hdrEnd < 0) return null;
  const hdr = lines.slice(i + 1, hdrEnd + 1);
  const totalCostCell = hdr.flatMap((l) => l.cells).filter((c) => /total cost|^kwd$|^usd$/i.test(c.text)).sort((a, b) => b.x1 - a.x1)[0];
  // The right-hand panel starts between the last products column and its own headings.
  const rightHead = hdr.concat(lines[i]).flatMap((l) => l.cells).filter((c) => /solids control|volume summary/i.test(c.text)).sort((a, b) => a.x0 - b.x0)[0];
  const rightFrom = totalCostCell && rightHead ? (totalCostCell.x1 + rightHead.x0) / 2 : (totalCostCell ? totalCostCell.x1 + 3 : 420);
  const leftHdr = mergeHeader(hdr.map((l) => ({ cells: l.cells.filter((c) => c.x0 < rightFrom) })));
  const col = (re) => leftHdr.find((c) => re.test(c.text));
  const currency = ((hdr.map(T).join(' ').match(/\b(kwd|usd|sar|aed|eur|gbp|qar|omr|bhd)\b/i) || [])[1] || '').toUpperCase() || null;
  const cNew = col(/new mud/i); const cMaint = col(/maint/i); const cSize = col(/size|unit$/i);
  const cPrice = col(/price/i); const cUnits = col(/units|total units/i); const cCost = col(/total cost/i) || totalCostCell;
  const nameTo = Math.min(...[cNew, cMaint].filter(Boolean).map((c) => c.x0)) - 2;
  const products = []; const right = []; let totalCost = null;
  let r = hdrEnd + 1;
  const stop = findLine(lines, /contingency chemicals|charts & graphs|recommended fluid treatment/i, r);
  const end = stop < 0 ? lines.length : stop;
  let section = 'products';
  for (; r < end; r++) {
    const l = lines[r];
    const left = l.cells.filter((c) => c.x0 < rightFrom); const rc = l.cells.filter((c) => c.x0 >= rightFrom);
    if (rc.length) right.push(rc);
    if (!left.length) continue;
    const t = T({ cells: left });
    if (/^total products cost/i.test(t)) { totalCost = num(left[left.length - 1].text); section = 'after'; continue; }
    if (section !== 'products') continue;
    const name = left.filter((c) => c.x1 <= nameTo).map((c) => c.text).join(' ');
    if (!name) continue;
    const p = { product: D.clean(name), new_mud_ppb: null, maint_ppb: null, unit_size: null, unit_price: null, units: null, cost: null };
    const sizeParts = [];
    for (const c of left.filter((x) => x.x1 > nameTo)) {
      const tgt = columnOf([cNew, cMaint, cSize, cPrice, cUnits, cCost].filter(Boolean), c);
      if (tgt === cSize || (!num(c.text) && c.text && tgt !== cCost)) sizeParts.push(D.clean(c.text));
      else if (tgt === cNew) p.new_mud_ppb = num(c.text);
      else if (tgt === cMaint) p.maint_ppb = num(c.text);
      else if (tgt === cPrice) p.unit_price = num(c.text);
      else if (tgt === cUnits) p.units = num(c.text);
      else if (tgt === cCost) p.cost = num(c.text);
    }
    p.unit_size = sizeParts.join(' ') || null;
    products.push(p);
  }
  // Fluid transfers and kill mud (rows with a fluid name; the empty "1 bbl" lines are blank rows).
  const transfers = []; let transferCost = null; let killCost = null;
  const ti = findLine(lines, /fluids? transfer/i, hdrEnd);
  if (ti >= 0) {
    const th = lines[ti].cells.filter((c) => c.x0 < rightFrom);
    const status = th.find((c) => /status/i.test(c.text));
    const tc = { price: th.find((c) => /price/i.test(c.text)), qty: th.find((c) => /qty|quantity/i.test(c.text)), cost: th.find((c) => /^cost/i.test(c.text)), unit: th.find((c) => /^unit$/i.test(c.text)) };
    for (let k = ti + 1; k < end; k++) {
      const left = lines[k].cells.filter((c) => c.x0 < rightFrom);
      const t = T({ cells: left });
      if (/^total in\/?out/i.test(t)) { transferCost = num(left[left.length - 1].text); continue; }
      if (/^total kill mud/i.test(t)) { killCost = num(left[left.length - 1].text); break; }
      const fluid = left.filter((c) => status && c.x1 < status.x0 - 2).map((c) => c.text).join(' ');
      if (!fluid) continue;
      const row = { fluid: D.clean(fluid), status: null, unit: null, unit_price: null, qty: null, cost: null };
      for (const c of left.filter((x) => !status || x.x1 >= status.x0 - 2)) {
        const tgt = columnOf([status, ...Object.values(tc)].filter(Boolean), c);
        if (tgt === status) row.status = D.clean(c.text);
        else if (tgt === tc.price) row.unit_price = num(c.text);
        else if (tgt === tc.qty) row.qty = num(c.text);
        else if (tgt === tc.cost) row.cost = num(c.text);
        else if (tgt === tc.unit) row.unit = [row.unit, D.clean(c.text)].filter(Boolean).join(' ');
      }
      transfers.push(row);
    }
  }
  // Right-hand side: headings, label / value pairs and shaker screen rows.
  const groups = []; let g = null;
  for (const rc of right) {
    const texts = rc.map((c) => D.clean(c.text));
    if (texts.length === 1 && !num(texts[0]) && texts[0] !== '-' && !/^\d/.test(texts[0])) { g = { title: texts[0], rows: [] }; groups.push(g); continue; }
    if (!g) { g = { title: 'Volume Summary', rows: [] }; groups.push(g); }
    g.rows.push(texts);
  }
  const volume = {}; const solids = {}; const screens = []; const challenges = [];
  for (const grp of groups) {
    for (const row of grp.rows) {
      if (/shaker|screen|cleaner|desilter|desander/i.test(grp.title) || /^(shaker|mud cleaner|desilter|desander)/i.test(row[0])) screens.push({ equipment: row[0], screens: row.slice(1).map((s) => s.replace(/\s+/g, '')) });
      else if (/challenge/i.test(grp.title)) challenges.push(row.join(' '));
      else if (row.length >= 2) {
        const v = row[row.length - 1]; const val = v === '-' ? null : num(v) ?? v;
        if (/solids|efficiency|dilution rate/i.test(grp.title) || /lgs|efficiency|wash ?out %|dilution rate/i.test(row[0])) solids[row.slice(0, -1).join(' ')] = val;
        else volume[row.slice(0, -1).join(' ')] = val;
      }
    }
  }
  return { currency, products, total_products_cost: totalCost, transfers, transfer_cost: transferCost, kill_mud_cost: killCost, volume, solids_control: solids, screens, offset_challenges: challenges };
}

function contingency(lines) {
  const i = findLine(lines, /^contingency chemicals/i);
  if (i < 0) return [];
  const head = lines[i + 1];
  if (!head) return [];
  const prods = head.cells.filter((c) => /^product$/i.test(D.clean(c.text)));
  const split = prods.length > 1 ? prods[1].x0 - 3 : Infinity;
  const halves = [head.cells.filter((c) => c.x0 < split), head.cells.filter((c) => c.x0 >= split)].filter((h) => h.length);
  const out = [];
  for (let r = i + 2; r < lines.length; r++) {
    const l = lines[r];
    if (/charts|recommended fluid|products cost|page \d+ of/i.test(T(l))) break;
    halves.forEach((h, k) => {
      const cells = l.cells.filter((c) => (k === 0 ? c.x0 < split : c.x0 >= split));
      if (!cells.length) return;
      const cConc = h.find((c) => /conc/i.test(c.text)); const cSize = h.find((c) => /size/i.test(c.text)); const cFn = h.find((c) => /function/i.test(c.text));
      const nameTo = (cConc ? cConc.x0 : Infinity) - 2;
      const row = { product: D.clean(cells.filter((c) => c.x1 <= nameTo).map((c) => c.text).join(' ')), conc_ppb: null, unit_size: null, function: null };
      if (!row.product) return;
      const size = [];
      for (const c of cells.filter((x) => x.x1 > nameTo)) {
        const tgt = columnOf([cConc, cSize, cFn].filter(Boolean), c);
        if (tgt === cConc && row.conc_ppb === null) row.conc_ppb = D.clean(c.text);
        else if (tgt === cFn) row.function = [row.function, D.clean(c.text)].filter(Boolean).join(' ');
        else size.push(D.clean(c.text));
      }
      row.unit_size = size.join(' ') || null;
      out.push(row);
    });
  }
  return out;
}

// Section cost footer: "Products Cost | Fluid In/Out Cost | Kill Mud | Cost per ft | Cost per bbl | Total Section Cost".
function costs(lines) {
  const i = findLine(lines, /products cost.*total section cost|total section cost/i);
  if (i < 0 || !lines[i + 1]) return null;
  const cols = lines[i].cells;
  const out = {};
  for (const c of lines[i + 1].cells) {
    const col = columnOf(cols, c);
    const t = D.clean(c.text);
    if (col) out[D.clean(col.text)] = /^-+$/.test(t) ? null : num(t.replace(/\s*[A-Z]{3}$/, '')) ?? t;
  }
  return out;
}

// Bulleted treatment plan; a heading such as "Lesson Learned and Recommendation" starts another list.
function treatmentPlan(lines) {
  const lists = []; let cur = null;
  const i = findLine(lines, /recommended fluid treatment plan/i);
  if (i < 0) return lists;
  const charts = findLine(lines, /product cost ?\/? ?(usage)? ?break ?up|charts & graphs/i, i + 1);
  const footer = findLine(lines, /products cost.*total section cost|page \d+ of \d+/i, i + 1);
  const end = [charts, footer].filter((x) => x > i).reduce((a, b) => Math.min(a, b), lines.length);
  let bulletX = null; let item = null;
  const push = () => { if (item && cur) cur.items.push(item.replace(/\s+/g, ' ').trim()); item = null; };
  cur = { title: 'Recommended Fluid Treatment Plan', items: [] }; lists.push(cur);
  for (let r = i + 1; r < end; r++) {
    const l = lines[r];
    const t = D.clean(T(l));
    if (!t) continue;
    const first = l.cells[0];
    const bullet = /^[•❖●▪■◦\-–]$/.test(D.clean(first.text)) || /^[•❖●▪■◦]\s/.test(t);
    const lone = /^[•❖●▪■◦\-–]$/.test(D.clean(first.text));
    const body = lone ? D.clean(T({ cells: l.cells.slice(1) })) : t.replace(/^[•❖●▪■◦]\s*/, '');
    if (bullet) { push(); bulletX = first.x0; item = body; continue; }
    // A short line on its own with no full stop is a heading.
    if (!item || (bulletX !== null && first.x0 <= bulletX + 1)) {
      if (t.length < 70 && !/[.:,]$/.test(t) && /^[A-Z]/.test(t) && /(lesson|recommendation|note|guideline|procedure|plan)/i.test(t)) { push(); cur = { title: t, items: [] }; lists.push(cur); continue; }
      push(); item = body; continue;
    }
    item = `${item} ${body}`;
  }
  push();
  return lists.filter((x) => x.items.length);
}

// One interval from its page lines (both pages of a two-page interval, in order).
function readIntervalPages(pages) {
  const firstOf = (fn) => { for (const p of pages) { const v = fn(p); if (v && (!Array.isArray(v) || v.length)) return v; } return null; };
  const summary = firstOf(intervalSummary);
  const lith = firstOf((p) => { const e = propertiesStart(p); return lithology(p, e > 0 ? e : p.length); });
  const props = firstOf(properties);
  const pv = firstOf(productsAndVolumes);
  const cont = firstOf(contingency) || [];
  const cost = firstOf(costs);
  const plan = pages.flatMap(treatmentPlan);
  const merged = [];
  for (const l of plan) { const m = merged.find((x) => x.title === l.title); if (m) m.items.push(...l.items.filter((it) => !m.items.includes(it))); else merged.push({ ...l, items: [...l.items] }); }
  return { summary, lithology: lith, properties: props, products: pv, contingency: cont, costs: cost, plan: merged };
}
const isTemplatePage = (lines) => !!propertiesHeader(lines) && (findLine(lines, /^interval summary$/i) >= 0 || findLine(lines, /products concentrations/i) >= 0);

module.exports = { readIntervalPages, isTemplatePage, propertiesHeader, properties, intervalSummary, lithology, productsAndVolumes, contingency, costs, treatmentPlan };
