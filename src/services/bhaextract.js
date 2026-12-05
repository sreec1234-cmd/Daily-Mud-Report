'use strict';
// BHA tallies kept in their own layout (service company BHA reports, rig BHA worksheets, joint-by-joint tallies,
// pictures of a tally, PDF work string reports) read into one clean table per BHA:
//   No. | Description | Qty | Serial No. | OD | ID | TJ OD | Weight | Length (per joint) | Connection | Notes
// The table is then mapped and validated by the normal import. Values keep the units of the source file; the
// unit goes in the header ("Length (ft)") where the import reads it.
const BHA = require('./bha');

const text = (v) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v)).replace(/[\r\n\t]+/g, ' ').replace(/""/g, '"').replace(/\s+/g, ' ').trim();
const letters = (s) => (String(s).match(/[a-z]/gi) || []).length;
const isFormulaJunk = (s) => /\b[A-Z]{1,2}\d+:[A-Z]{1,2}\d+\b/.test(s) || /^[=+]/.test(s);

// ---------- values ----------
function fracNum(s) {
  let m = s.match(/^(\d+)\s*[- ]\s*(\d+)\s*\/\s*(\d+)$/); // 6-3/4, 8 1/4
  if (m) return Number(m[1]) + Number(m[2]) / Number(m[3]);
  m = s.match(/^(\d+)\/(\d+)$/); // 3/4
  if (m && Number(m[1]) < Number(m[2])) return Number(m[1]) / Number(m[2]);
  m = s.match(/^(\d{1,2})(\d)\/(2|4|8|16|32|64)$/); // 81/4 written without the space
  if (m && Number(m[2]) < Number(m[3])) return Number(m[1]) + Number(m[2]) / Number(m[3]);
  m = s.match(/^\d+(\.\d+)?$|^\.\d+$/);
  if (m) return Number(s);
  return null;
}
// A number from a cell: 12.25, 1,234.5, 6-3/4", 8 1/4", 2.143", '-' (none).
function parseNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = text(v).replace(/[″”“"]+|''|’’|\bin\b\.?|\bft\b|\bppf\b|\blb\/ft\b/gi, '').replace(/,(?=\d{3}\b)/g, '').trim();
  if (!s || s === '-' || s === '—') return null;
  s = s.replace(/\s+/g, ' ');
  return fracNum(s);
}
// A diameter cell: a number, or "15.75/9.5" (gauge / body) which gives both.
function parseDia(v) {
  if (typeof v === 'number') return { d: Number.isFinite(v) ? v : null, gauge: null };
  const s = text(v).replace(/[″”“"]+|''/g, '').trim();
  const m = s.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (m && (m[1].includes('.') || m[2].includes('.') || (Number(m[1]) > 2 && Number(m[2]) > 2)) && !(Number(m[1]) < Number(m[2]) && !m[1].includes('.') && !m[2].includes('.') && /^(2|4|8|16|32|64)$/.test(m[2]))) {
    const a = Number(m[1]); const b = Number(m[2]);
    return { d: Math.min(a, b), gauge: Math.max(a, b) };
  }
  return { d: parseNum(v), gauge: null };
}
// The first size in a description: 16" bit, 9 1/2" motor, 8-1/2" PDC.
function sizeIn(desc) {
  const m = String(desc).match(/(\d+(?:\.\d+)?(?:\s*[- ]\s*\d+\/\d+)?|\d{2,3}\/\d+)\s*(?:"|''|”|″|in\b)/i);
  return m ? parseNum(m[1]) : null;
}
const qtyIn = (desc) => { const m = String(desc).match(/\b(\d+)\s*(jts?|joints?|stds?)\b/i); return m ? Number(m[1]) : null; };

// ---------- header ----------
const UNIT_ONLY = /^\(?(in|inch|inches|mm|cm|ft|feet|m|lb\/ft|lbs\/ft|ppf|kg\/m|lbm?|lbf|lbs|kg|klb|ton|t|deg|°|%|psi|kn|n|1\/ft)\)?$/i;
// OCR misreads in short headers: "op" / "0D" for OD, "lD" for ID.
const fixOcr = (h) => h.replace(/\b[o0][dpb0o]\b/gi, 'od').replace(/\b[il1|][dpb0o]\b/gi, 'id').replace(/\bt[o0]ta[lt1i|]\b/gi, 'total');

function classifyHeader(raw) {
  const h = fixOcr(text(raw).toLowerCase());
  if (!h) return null;
  const n = h.replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9#./ ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/fish/.test(n)) return 'ignore';
  if (/location|distance|depth|from bit|buoy|bouy/.test(n)) return 'ignore';
  if (/accum|cumul|\bcum\b|total/.test(n)) {
    if (/weight|wt|lbm|lbs|\blb\b/.test(n)) return 'ignore';
    if (/accum|cumul|\bcum\b/.test(n)) return 'cum';
    return 'total'; // the running total, unless another column is the accumulated length
  }
  if (/^(#|no|no\.|item #|item no\.?|item|order|s\.? ?no\.?|sr\.? ?no\.?|seq|position|pos)$/.test(n)) return 'seq';
  if (/serial|s\/n/.test(n)) return 'serial';
  if (/tool ?joint|^tj|t\.j\./.test(n)) return /\bid\b|i\.d/.test(n) ? 'tjid' : 'tjod';
  if (/gauge|gage|max ?od|maxod|blade|stab od/.test(n)) return 'gauge';
  if (/^(o\.? ?d\.?|od|outer ?diameter|outerdiameter|outside diameter|body od|nom od|od in|size)\b/.test(n) || /^od\b/.test(n)) return 'od';
  if (/^(i\.? ?d\.?|id|inner ?diameter|innerdiameter|inside diameter|bore|min ?id|minid)\b/.test(n)) return 'id';
  if (/ppf|lbs?\/ft|lb\/ft|kg\/m|nominal ?weight|nominalweight|unit weight|adj.*weight/.test(h.replace(/\s/g, '')) || /^(weight|wt|nw)$/.test(n)) return 'weight';
  if (/weight|wt\b|lbm|lbs\b/.test(n)) return 'ignore';
  if (/^(qty|quantity|count|joints|jts|no of joints|nos|pcs)\b/.test(n)) return 'qty';
  if (/length|^len\b|^len\.?$/.test(n)) return 'length';
  if (/description|^tool$|^tool |^tools?$|^items?$|component|^name$|equipment|^bha component|itemdescription/.test(n)) return 'desc';
  if (/^pin$|bottom ?conn|bottomconnection|^bottom$/.test(n)) return 'pin';
  if (/^box$|top ?conn|topconnection|^top$|connectio|^conn|thread/.test(n)) return 'box';
  if (/remark|note|comment/.test(n)) return 'notes';
  if (/stand|std|rack|jnt|joint no/.test(n)) return 'aux';
  return null;
}

function unitOf(raw, kind) {
  const h = text(raw).toLowerCase();
  if (kind === 'len') { if (/\bft\b|feet|\(ft\)/.test(h)) return 'ft'; if (/\(m\)|\bm\b|metre|meter/.test(h)) return 'm'; return null; }
  if (kind === 'dia') { if (/\bmm\b/.test(h)) return 'mm'; if (/\bin\b|inch|"/.test(h)) return 'in'; return null; }
  if (kind === 'wt') { if (/kg\/m/.test(h)) return 'kg/m'; if (/lb|ppf/.test(h)) return 'lb/ft'; return null; }
  return null;
}

const cellsOf = (row, covered, r) => (row || []).map((v, c) => (covered && covered.has(`${r}:${c}`) ? '' : v));

// Finds the header row: a description column and at least two of OD, ID, length, weight, serial.
function findHeader(rows, covered) {
  let best = null;
  for (let r = 0; r < Math.min(rows.length, 80); r++) {
    const row = cellsOf(rows[r], covered, r);
    if (row.filter((v) => text(v)).length < 4) continue;
    let cls = row.map((v) => (letters(text(v)) ? classifyHeader(v) : null));
    // A header split over two rows ("OD" over "(in)", or two lines of words).
    const next = cellsOf(rows[r + 1], covered, r + 1);
    const nextTexts = next.map(text).filter(Boolean);
    let units = null; let two = false;
    if (nextTexts.length && nextTexts.every((t) => UNIT_ONLY.test(t))) units = next.map(text);
    else if (nextTexts.length >= 3 && next.every((v) => typeof v !== 'number') && nextTexts.every((t) => letters(t) >= 1 && !/\d{2,}/.test(t))) {
      const joined = row.map((v, c) => `${text(v)} ${text(next[c])}`.trim());
      const cls2 = joined.map((v) => (letters(v) ? classifyHeader(v) : null));
      if (cls2.filter(Boolean).length > cls.filter(Boolean).length) { cls = cls2; two = true; }
    }
    const has = (k) => cls.includes(k);
    const score = ['od', 'id', 'length', 'weight', 'serial'].filter(has).length;
    if (!has('desc') || score < 2) continue;
    // A header read over two rows must do better than the second row on its own.
    const s = score + (has('seq') ? 0.5 : 0) + (has('qty') ? 0.5 : 0) - (two ? 0.25 : 0);
    if (!best || s > best.score) {
      const labels = row.map((v, c) => `${text(v)} ${two ? text(next[c]) : ''} ${units && units[c] ? `(${units[c]})` : ''}`.trim());
      best = { r, cls, labels, score: s, skip: units || two ? 1 : 0 };
    }
  }
  return best;
}

const STOP = /^(total[:\s]*$|total length|totals?\b|back ?up|backup|signature|prepared by|bit data|stabili[sz]er.*summary|spare|standby|lay ?down|l\/d\b|pipe tally)/i;

// One sheet (rows of cells) to BHA components. Returns null when it is not a BHA tally.
function fromRows(rows, covered) {
  const hdr = findHeader(rows, covered);
  if (!hdr) return null;
  // "Total length" is the running total unless an accumulated column exists (then it is the item total).
  if (hdr.cls.includes('cum')) hdr.cls = hdr.cls.map((k) => (k === 'total' ? 'ignore' : k));
  else hdr.cls = hdr.cls.map((k) => (k === 'total' ? 'cum' : k));
  const col = {}; // first column of each class
  hdr.cls.forEach((k, c) => { if (k && col[k] === undefined) col[k] = c; });
  const all = (k) => hdr.cls.map((x, c) => (x === k ? c : -1)).filter((c) => c >= 0);
  // A table read from left to right: OD and ID are the first two diameter columns ("OD", "ID", "Gauge").
  const units = {
    len: unitOf(hdr.labels[col.length], 'len') || unitOf(hdr.labels[col.cum], 'len'),
    dia: unitOf(hdr.labels[col.od], 'dia') || unitOf(hdr.labels[col.id], 'dia'),
    wt: unitOf(hdr.labels[col.weight], 'wt'),
  };
  const comps = [];
  let started = false;
  for (let r = hdr.r + 1 + hdr.skip; r < rows.length; r++) {
    const row = cellsOf(rows[r], covered, r);
    const texts = row.map(text);
    const filled = texts.filter(Boolean);
    if (!filled.length) continue;
    const first = filled[0];
    if (STOP.test(first) || texts.some((t) => /^total:?$/i.test(t) || /^back ?up\b/i.test(t))) { if (started || /^back/i.test(first)) break; continue; }
    // A line merged across the table (a section title or a note such as "F/C: ...") ends the tally.
    if (started && filled.length >= 1 && new Set(filled).size === 1 && filled.length === texts.filter(Boolean).length && parseNum(first) === null && (rows[r] || []).filter((v) => text(v)).length > 3) break;
    // The description: the description column, or the nearest cell before it that holds the name
    // (merged cells and rack / stand columns that sometimes carry it).
    let desc = col.desc !== undefined ? texts[col.desc] : '';
    if (!desc || letters(desc) < 2 || isFormulaJunk(desc)) {
      const cand = [];
      for (let c = 0; c < row.length; c++) {
        if (c === col.desc) continue;
        const k = hdr.cls[c];
        if (k && !['seq', 'aux', 'desc', null].includes(k)) continue;
        if (c > (col.desc ?? 0) + 1) continue;
        const t = texts[c];
        if (t && letters(t) >= 2 && !isFormulaJunk(t)) cand.push({ t, d: Math.abs(c - (col.desc ?? 0)) });
      }
      cand.sort((a, b) => a.d - b.d);
      desc = cand.length ? cand[0].t : '';
    }
    desc = text(desc).replace(/\s*\/\s*$/, '');
    const get = (k) => (col[k] === undefined ? null : row[col[k]]);
    const od = parseDia(get('od'));
    const id = parseDia(get('id'));
    const len = parseNum(get('length'));
    // Filler lines (only a running total) are skipped; a line with sizes but no name is kept so the check flags it.
    if ((!desc || letters(desc) < 2) && len === null && od.d === null) continue;
    if (!desc || letters(desc) < 2) desc = '';
    if (/^(rig|area|well|operator|date|page|mud|bha\b)[\s#:.]/i.test(desc) && len === null) continue;
    const notes = [];
    const gaugeCols = all('gauge');
    let gauge = od.gauge;
    let gaugeLabel = 'Gauge';
    for (const c of gaugeCols) { const g = parseDia(row[c]).d; if (g !== null) { gauge = g; if (/max/i.test(hdr.labels[c])) gaugeLabel = 'Max OD'; } }
    if (len === null && od.d === null && gauge !== null && comps.length) {
      // A blade or sleeve listed on its own line with only a gauge (a stabilizer on the motor): a note on the tool it sits on.
      comps[comps.length - 1].notes.push(`${desc} ${gauge}`);
      continue;
    }
    started = true;
    const c = {
      seq: parseNum(get('seq')),
      description: desc,
      qty: parseNum(get('qty')),
      serial: text(get('serial')) || null,
      od: od.d, id: id.d, gauge, gaugeLabel,
      tjod: parseDia(get('tjod')).d, tjid: parseDia(get('tjid')).d,
      weight: parseNum(get('weight')),
      len,
      cum: col.cum !== undefined ? parseNum(row[col.cum]) : null,
      pin: text(get('pin')), box: text(get('box')),
      notes,
    };
    // Remarks, and words written in the rack / stand columns ("Float valve"), not a lone vendor or rack name.
    for (const k of ['notes', 'aux']) for (const cc of all(k)) { const t = texts[cc]; if (t && letters(t) >= 4 && t !== desc && (k === 'notes' || /\s/.test(t))) notes.push(t); }
    // Unlabelled columns at the right that hold remarks (F/C TOP@249.85).
    texts.forEach((t, cc) => { if (!hdr.cls[cc] && !text(rows[hdr.r][cc]) && t && letters(t) >= 2 && cc > (col.desc ?? 0) + 1 && t !== desc) notes.push(t); });
    comps.push(c);
  }
  if (comps.length < 2) return null;
  return { comps, units, header: hdr };
}

// ---------- PDF work string reports (rows like "17 G105 19.5# Drill Pipe 120 NC50 NC50 5.000 3.250 5.950 22.15 22.15 1314.70 19.50 ...") ----------
function fromPdfLines(doc) {
  const out = [];
  for (const b of doc.blocks || []) {
    const lines = (b.lines || []).map((l) => l.cells.map((c) => text(c.text)));
    const all = lines.map((l) => l.join(' ')).join('\n');
    if (!/qty/i.test(all) || !/accum/i.test(all) || !/\bOD\b/.test(all)) continue;
    const lenFt = /\bft\b/.test(all); const dia = /\bin\b/.test(all); const wtLb = /lb\/ft/.test(all);
    const comps = [];
    for (const cells of lines) {
      if (cells.length < 8 || !/^\d+$/.test(cells[0]) || letters(cells[1]) < 2) continue;
      let q = 2; let qty = 1;
      if (/^\d+$/.test(cells[2])) { qty = Number(cells[2]); q = 3; }
      // The numbers at the end of the row: body OD, min ID, max OD, item length, total length, accumulated length,
      // nominal weight, total weight, accumulated weight.
      const tail = [];
      let k = cells.length - 1;
      while (k >= q && parseNum(cells[k]) !== null && /^-?[\d.,]+$/.test(cells[k])) { tail.unshift(parseNum(cells[k])); k--; }
      if (tail.length < 6) continue;
      const conns = cells.slice(q, k + 1);
      const [odv, idv, maxod, itemLen, totLen, accum, nw] = tail;
      comps.push({ seq: Number(cells[0]), description: cells[1], qty, serial: null, od: odv, id: idv, gauge: maxod, gaugeLabel: 'Max OD', tjod: null, tjid: null, weight: tail.length >= 9 ? nw : null, len: itemLen, cum: accum, totLen, pin: conns[0] || '', box: conns[1] || '', notes: [] });
    }
    if (comps.length >= 2) out.push({ name: b.name, comps, units: { len: lenFt ? 'ft' : 'm', dia: dia ? 'in' : 'mm', wt: wtLb ? 'lb/ft' : 'kg/m' }, title: (lines.find((l) => /work string/i.test(l.join(' '))) || []).join(' ') });
  }
  return out;
}

// ---------- tidy ----------
const PIPE_GROUP = new Set(['Drill pipe', 'HWDP', 'Drill collar', 'Non-mag drill collar']);
const baseName = (d) => text(d).replace(/\s*(#\s*\d+|\(\s*\d+\s*\)|[-\s]*\d{1,4})$/, '').trim().toLowerCase().replace(/[\s'"″”]+/g, '');

function tidy(found) {
  const { comps, units } = found;
  // Item length or total over all joints: when the running total grows by the item length × qty, the length is per joint.
  let perJoint = true;
  const withCum = comps.filter((c) => c.cum !== null && c.len !== null);
  const multi = comps.map((c, i) => ({ c, i })).filter(({ c }) => (c.qty || qtyIn(c.description) || 1) > 1 && c.len !== null);
  if (withCum.length >= 3 && multi.length) {
    let votesItem = 0; let votesJoint = 0;
    const up = withCum[withCum.length - 1].cum > withCum[0].cum; // bit first: the running total grows down the list
    for (const { c, i } of multi) {
      const nb = [comps[i - 1], comps[i + 1]].filter((x) => x && x.cum !== null);
      const q = c.qty || qtyIn(c.description);
      for (const x of nb) {
        const diff = Math.abs(c.cum - x.cum);
        // The running total at an item includes the item, so compare with the item below it.
        if (x !== (up ? comps[i - 1] : comps[i + 1])) continue;
        if (Math.abs(diff - c.len) < 0.02 * c.len + 0.02) votesItem++;
        if (Math.abs(diff - c.len * q) < 0.02 * c.len * q + 0.02) votesJoint++;
      }
    }
    if (votesItem > votesJoint) perJoint = false;
  }
  if (found.pdf) perJoint = true;
  // No running total to check: "27 JTS ... HWDP  837.00" is the length of all the joints when one joint would be 25-48 ft (7.5-14.5 m).
  const jointOk = (l) => (units.len === 'm' ? l >= 7.5 && l <= 14.5 : l >= 25 && l <= 48);
  const totalOfJoints = (c) => !withCum.length && !c.qty && qtyIn(c.description) > 1 && c.len !== null && jointOk(c.len / qtyIn(c.description)) && !jointOk(c.len);
  let out = comps.map((c) => {
    let type = BHA.classify(c.description, null);
    const qty = c.qty || qtyIn(c.description) || 1;
    let len = c.len;
    if ((!perJoint || totalOfJoints(c)) && qty > 1 && len !== null) len /= qty;
    const notes = [...c.notes];
    let od = c.od; let tjod = c.tjod;
    if (od === null && (type === 'Bit' || type === 'Under-reamer')) od = sizeIn(c.description); // "16" DEEP BIT" with the OD cell blank
    if (c.gauge !== null && od !== null && c.gauge > od + 0.01) {
      if (type === 'Bit' || type === 'Under-reamer') { notes.unshift(`Body OD ${od}`); od = c.gauge; } else if ((type === 'Drill pipe' || type === 'HWDP') && tjod === null) tjod = c.gauge; else notes.unshift(`${c.gaugeLabel || 'Gauge'} ${c.gauge} ${units.dia || 'in'}`);
    } else if (c.gauge !== null && od === null) od = c.gauge;
    // Nozzles written in the bit's connection cell (3X22, JETS-9x16, NOZZLE: 12*3+13*3).
    let conn = [c.pin, c.box].filter(Boolean);
    const noz = conn.find((t) => /jet|nozzle|tfa|\d+\s*[x*]\s*\d+/i.test(t) && !/reg|if\b|fh|nc\d|h90/i.test(t));
    if (noz) { notes.push(`Nozzles ${noz.replace(/^(jets?|nozzles?)\s*[-:]?\s*/i, '')}`); conn = conn.filter((t) => t !== noz); }
    // Only a bit has nozzles: "22" Kymera" with jets 9x16 is the bit even though its name does not say so.
    if (noz && type === 'Other') type = 'Bit';
    conn = conn.filter((t) => t && t !== '-' && t !== '\\' && t !== '/');
    const connection = conn.length === 2 && conn[0] === conn[1] ? conn[0] : conn.join(' x ');
    return { seq: c.seq, description: c.description, type, qty, serial: c.serial, od, id: c.id, tjod, tjid: c.tjid, weight: c.weight, len, connection, notes };
  });
  // Joint-by-joint tallies: consecutive joints of the same pipe become one line with a quantity.
  const grouped = [];
  for (const c of out) {
    const p = grouped[grouped.length - 1];
    if (p && PIPE_GROUP.has(c.type) && p.type === c.type && baseName(p.description) === baseName(c.description) && p.od === c.od && p.id === c.id && (p.weight === c.weight || p.weight === null || c.weight === null) && c.len !== null && p.len !== null) {
      const total = p.len * p.qty + c.len * c.qty;
      p.qty += c.qty; p.len = total / p.qty;
      if (c.serial) p.serials.push(c.serial);
      p.joined = true;
      for (const n of c.notes) if (!p.notes.includes(n)) p.notes.push(n);
      continue;
    }
    grouped.push({ ...c, serials: c.serial ? [c.serial] : [] });
  }
  out = grouped.map((c) => {
    if (c.joined) c.description = c.description.replace(/\s*(#\s*\d+|[-\s]*\d{1,4})$/, '').trim() || c.description;
    return { ...c, serial: c.serials.length ? [...new Set(c.serials)].join(', ') : null };
  });
  return out;
}

const r4 = (v) => (v === null || v === undefined ? null : Math.round(v * 10000) / 10000);
function toSheet(name, comps, units, info) {
  const L = units.len || 'ft'; const D = units.dia || 'in'; const Wt = units.wt || 'lb/ft';
  const rows = [['No.', 'Description', 'Type', 'Qty', 'Serial No.', `OD (${D})`, `ID (${D})`, `TJ OD (${D})`, `TJ ID (${D})`, `Weight (${Wt})`, `Length (${L})`, 'Connection', 'Notes']];
  // Numbered from the bit (No. 1), whichever way round the tally is written.
  const bitLast = comps.length > 1 && comps[comps.length - 1].type === 'Bit' && comps[0].type !== 'Bit';
  // The file's own numbers are kept when every line has one and no joints were grouped; otherwise numbered from the bit.
  const keep = !info.ocr && comps.every((c) => c.seq !== null && c.seq !== undefined && !c.joined); // OCR item numbers are not trusted ("11" read as "1")
  comps.forEach((c, i) => rows.push([keep ? c.seq : bitLast ? comps.length - i : i + 1, c.description, c.type === 'Other' ? null : c.type, c.qty, c.serial, r4(c.od), r4(c.id), r4(c.tjod), r4(c.tjid), r4(c.weight), r4(c.len), c.connection || null, c.notes.join('; ') || null]));
  return { name, rows, extracted: true, info };
}

// Infer units the file does not state: lengths of pipe joints near 30 are feet, near 9.4 metres; diameters over 30 are mm.
function inferUnits(comps, units) {
  const u = { ...units };
  if (!u.len) {
    const joints = comps.filter((c) => ['Drill pipe', 'HWDP', 'Drill collar'].includes(c.type) && c.len);
    const med = joints.length ? joints.map((c) => c.len).sort((a, b) => a - b)[Math.floor(joints.length / 2)] : null;
    u.len = med !== null && med < 15 ? 'm' : 'ft';
  }
  if (!u.dia) u.dia = Math.max(...comps.map((c) => c.od || 0)) > 40 ? 'mm' : 'in';
  if (!u.wt) {
    // lb/ft and kg/m differ by 1.488: drill pipe of 5" weighs 19.5 lb/ft (29 kg/m).
    u.wt = u.dia === 'mm' ? 'kg/m' : 'lb/ft';
  }
  return u;
}

// Entry point used by the import (spec.extract).
function extract(doc, sheets) {
  const found = [];
  const notes = [];
  if (doc && doc.kind === 'pdf') {
    for (const f of fromPdfLines(doc)) found.push({ name: `${f.title ? f.title.replace(/^work string:\s*/i, '') : f.name} (read from ${f.name})`, comps: f.comps, units: f.units, pdf: true });
  }
  if (!found.length) {
    for (const sh of sheets || []) {
      // Hidden sheets count too: design software keeps its clean component table on a hidden sheet.
      const f = fromRows(sh.rows || [], sh.covered);
      if (f) found.push({ name: `${sh.name} (BHA read)`, comps: f.comps, units: f.units, source: sh.name, ocr: !!sh.ocr });
    }
  }
  const out = [];
  for (const f of found) {
    const comps = tidy(f);
    const units = inferUnits(comps, f.units);
    const withOd = comps.filter((c) => c.od !== null).length; const withLen = comps.filter((c) => c.len !== null).length;
    const bits = comps.filter((c) => c.type === 'Bit').length;
    const score = (withOd + withLen) / (2 * comps.length) + (bits === 1 ? 0.5 : 0) + Math.min(comps.length, 40) / 400;
    out.push({ score, sheet: toSheet(f.name, comps, units, { components: comps.length, source: f.source || null, ocr: !!f.ocr }) });
  }
  // The best reading first (a workbook can hold the same BHA in two layouts); otherwise the workbook order.
  const top = Math.max(...out.map((o) => o.score));
  out.sort((a, b) => (b.score >= top - 0.75 ? 1 : 0) - (a.score >= top - 0.75 ? 1 : 0));
  if (out.length) notes.push(`${out.length === 1 ? 'One BHA' : `${out.length} BHAs`} read from the file: ${out.map((o) => `${o.sheet.name.replace(/ \(BHA read\)$/, '')} (${o.sheet.info.components} lines)`).join(', ')}. Pipe joints listed one by one are grouped into one line with the number of joints.`);
  return { sheets: out.map((o) => o.sheet), notes };
}

module.exports = { extract, parseNum, parseDia, sizeIn, classifyHeader, fromRows, tidy };
