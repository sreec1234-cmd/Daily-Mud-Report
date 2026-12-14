'use strict';
// Tubular database and downhole tools library.
//  - The tubular database (tubulars-data.js, from "Tubular Database.xlsx"): casing with its ratings goes into the Casing
//    Master; drill pipe, heavy weight drill pipe and drill collars go into the Drill String Master as "Tubular".
//  - The downhole tools library: standard tools (motor, MWD, LWD, RSS, jar, accelerator, stabilizers, reamers, subs,
//    non-magnetic and pony collars, under-reamer) in the usual sizes, with typical ID, length and connection, in the
//    Drill String Master as "Downhole tool". They are typical values: replace them with the vendor's data sheet.
// Both are loaded when the database is upgraded to version 22 and can be loaded again from the Drill String Master. A
// row that is already there keeps what it has: only its empty fields are filled.
const { CASING, DRILL_PIPE, HWDP, DRILL_COLLARS } = require('./tubulars-data');

const IN = 25.4; // mm
const PPF = 0.45359237 / 0.3048; // kg/m per lb/ft
const BBLFT = 0.158987294928 / 0.3048; // m3/m per bbl/ft
const PSI = 6.894757293; // kPa
const KLB = 4.4482216152605; // kN
const STEEL = 7850; // kg/m3
const TUBULAR_SOURCE = 'Tubular Database';
const TOOLS_SOURCE = 'Standard downhole tools (typical)';
const TUBULAR_TYPES = ['Drill pipe', 'HWDP', 'Drill collar'];

const V22_SQL = `
ALTER TABLE drillstring_master ADD COLUMN category TEXT;
ALTER TABLE drillstring_master ADD COLUMN capacity_m3m REAL;
ALTER TABLE drillstring_master ADD COLUMN displacement_m3m REAL;
ALTER TABLE drillstring_master ADD COLUMN source TEXT;
ALTER TABLE casing_master ADD COLUMN collapse_kpa REAL;
ALTER TABLE casing_master ADD COLUMN burst_kpa REAL;
ALTER TABLE casing_master ADD COLUMN body_yield_kn REAL;
ALTER TABLE casing_master ADD COLUMN joint_json TEXT;
ALTER TABLE casing_master ADD COLUMN capacity_m3m REAL;
ALTER TABLE casing_master ADD COLUMN displacement_m3m REAL;
`;
const SI_UNITS_V22 = [['pipe_capacity', 'm3/m']];

// Category of a Drill String Master row: tubulars (pipe and collars) or downhole tools.
const categoryOf = (type) => (TUBULAR_TYPES.includes(type) ? 'Tubular' : 'Downhole tool');
const area = (dMm) => (Math.PI / 4) * (dMm / 1000) ** 2; // m2

// 9.625 -> 9-5/8, 2.8125 -> 2-13/16, 2.8 -> 2.8 (to 1/64 in).
function frac(x) {
  const w = Math.floor(x + 1e-9);
  const f = (x - w) * 64; let n = Math.round(f);
  if (Math.abs(f - n) > 0.02) return String(Number(x.toFixed(3)));
  if (n === 64) return String(w + 1);
  if (!n) return String(w);
  let d = 64; while (n % 2 === 0) { n /= 2; d /= 2; }
  return w ? `${w}-${n}/${d}` : `${n}/${d}`;
}
// "2 3/8" (as the sheet writes it) -> { label: '2-3/8', inch: 2.375 }
function odText(t) {
  const s = String(t).trim();
  const m = s.match(/^(\d+)(?:[\s-]+(\d+)\/(\d+))?$/);
  if (!m) return { label: s, inch: Number(s) };
  const inch = Number(m[1]) + (m[2] ? Number(m[2]) / Number(m[3]) : 0);
  return { label: frac(inch), inch };
}
const r = (v, d = 3) => (v === null || v === undefined ? null : Number(Number(v).toFixed(d)));

// ---------- Rows ----------
function tubularRows() {
  const out = [];
  for (const [od, ppf, idIn, cap, disp] of DRILL_PIPE) {
    const o = odText(od);
    out.push({ component_type: 'Drill pipe', description: `${o.label}" Drill pipe ${ppf} lb/ft`, od_mm: o.inch * IN, id_mm: idIn * IN, weight_kgm: ppf * PPF,
      length_m: 9.45, capacity_m3m: cap * BBLFT, displacement_m3m: disp * BBLFT });
  }
  for (const [od, ppf, idIn, cap, disp] of HWDP) {
    const o = odText(od);
    out.push({ component_type: 'HWDP', description: `${o.label}" HWDP ${ppf} lb/ft`, od_mm: o.inch * IN, id_mm: idIn * IN, weight_kgm: ppf * PPF,
      length_m: 9.45, capacity_m3m: cap * BBLFT, displacement_m3m: disp * BBLFT });
  }
  for (const [od, idIn, ppf, cap, disp] of DRILL_COLLARS) {
    const o = odText(od);
    out.push({ component_type: 'Drill collar', description: `${o.label}" Drill collar ${frac(idIn)}" ID`, od_mm: o.inch * IN, id_mm: idIn * IN, weight_kgm: ppf * PPF,
      length_m: 9.14, capacity_m3m: cap * BBLFT, displacement_m3m: disp * BBLFT });
  }
  return out.map((x) => ({ ...x, category: 'Tubular', source: TUBULAR_SOURCE, notes: null, connection: null }));
}

function casingRows() {
  return CASING.map(([od, ppf, grade, collapse, iy, js, body, wall, idIn, drift]) => {
    const conns = ['STC', 'LTC', 'BTC'].filter((c, i) => js[i] !== null || iy[i + 1] !== null);
    const burst = iy.find((x) => x !== null);
    const joint = {
      internal_yield_kpa: Object.fromEntries(['PE', 'STC', 'LTC', 'BTC'].map((c, i) => [c, iy[i] === null ? null : r(iy[i] * PSI, 0)]).filter(([, v]) => v !== null)),
      joint_strength_kn: Object.fromEntries(['STC', 'LTC', 'BTC'].map((c, i) => [c, js[i] === null ? null : r(js[i] * KLB, 0)]).filter(([, v]) => v !== null)),
    };
    const odMm = od * IN; const idMm = idIn * IN;
    return {
      description: `${frac(od)}" ${ppf} lb/ft`, grade, od_mm: odMm, weight_kgm: ppf * PPF, id_mm: idMm, wall_mm: wall === null ? (odMm - idMm) / 2 : wall * IN,
      drift_mm: drift === null ? null : drift * IN, connection: conns.join(' / ') || null, source: TUBULAR_SOURCE,
      collapse_kpa: collapse === null ? null : collapse * PSI, burst_kpa: burst === undefined ? null : burst * PSI, body_yield_kn: body === null ? null : body * KLB,
      joint_json: JSON.stringify(joint), capacity_m3m: area(idMm), displacement_m3m: area(odMm) - area(idMm),
    };
  });
}

// Standard downhole tools: [size label, OD in, ID in, connection]
const TOOL_SIZES = [
  ['4-3/4', 4.75, 2.25, 'NC38 (3-1/2" IF)'],
  ['6-3/4', 6.75, 2.8125, 'NC50 (4-1/2" IF)'],
  ['8', 8, 2.8125, '6-5/8" REG'],
  ['9-1/2', 9.5, 3, '7-5/8" REG'],
];
// [name, component type, length ft by size [4-3/4, 6-3/4, 8, 9-1/2], note]
const TOOLS = [
  ['Mud motor (PDM)', 'Motor', [25, 27, 29, 31], 'Bent housing positive displacement motor; ID is the bypass / rotor bore.'],
  ['MWD tool', 'MWD', [30, 30, 30, 30], 'Measurement while drilling (directional survey and gamma ray).'],
  ['LWD tool', 'LWD', [25, 25, 25, 25], 'Logging while drilling (resistivity / density / neutron).'],
  ['Rotary steerable system (RSS)', 'RSS', [14, 15, 16, 17], 'Steering unit and control collar.'],
  ['Drilling jar', 'Jar', [30, 32, 32, 33], 'Hydraulic / mechanical drilling jar.'],
  ['Jar accelerator', 'Accelerator', [30, 32, 32, 33], 'Placed above the jar.'],
  ['Near-bit stabilizer', 'Stabilizer', [6, 6, 7, 7], 'Blade OD to suit the hole size; OD here is the body.'],
  ['String stabilizer', 'Stabilizer', [6, 6, 7, 7], 'Blade OD to suit the hole size; OD here is the body.'],
  ['Roller reamer', 'Stabilizer', [7, 7, 8, 8], 'Cutter OD to suit the hole size; OD here is the body.'],
  ['Under-reamer', 'Under-reamer', [9, 10, 11, 12], 'Hydraulic expandable under-reamer; opened size per job.'],
  ['Shock sub', 'Shock sub', [12, 12, 13, 13], ''],
  ['Float sub', 'Float sub', [3, 3, 3, 3], 'Holds the float valve.'],
  ['Bit sub', 'Sub', [3, 3, 3, 3], 'Bit box x box.'],
  ['Circulating sub', 'Sub', [4, 4, 4, 4], 'Ball / dart operated circulating sub.'],
  ['Crossover sub', 'Crossover', [3, 3, 3, 3], 'Connections per string.'],
  ['Non-magnetic drill collar (NMDC)', 'Non-mag drill collar', [30, 30, 30, 30], ''],
  ['Pony drill collar', 'Pony drill collar', [10, 10, 10, 10], 'Short drill collar.'],
];
// ---------- Stabilizer, crossover, drilling jar and sub databases (version 24) ----------
const toolRow = (type, description, odIn, idIn, lengthFt, connection, note) => {
  const odMm = odIn * IN; const idMm = idIn * IN;
  return { component_type: type, description, od_mm: odMm, id_mm: idMm, weight_kgm: (area(odMm) - area(idMm)) * STEEL, length_m: lengthFt * 0.3048, connection,
    category: 'Downhole tool', source: TOOLS_SOURCE, capacity_m3m: area(idMm), displacement_m3m: area(odMm) - area(idMm),
    notes: `Typical values; replace with the vendor's data sheet.${note ? ` ${note}` : ''}` };
};
// Stabilizers by hole size: [hole, body OD in, ID in, connection, length ft of a near-bit / string stabilizer].
const STAB_HOLES = [
  ['6', 4.75, 2.25, 'NC38 (3-1/2" IF)', 5], ['6-1/8', 4.75, 2.25, 'NC38 (3-1/2" IF)', 5],
  ['8-1/2', 6.5, 2.8125, 'NC46 (4" IF)', 6], ['8-1/2', 6.75, 2.8125, 'NC50 (4-1/2" IF)', 6], ['9-7/8', 6.75, 2.8125, 'NC50 (4-1/2" IF)', 6],
  ['10-5/8', 8, 2.8125, '6-5/8" REG', 7], ['12-1/4', 8, 2.8125, '6-5/8" REG', 7], ['12-1/4', 9.5, 3, '7-5/8" REG', 7.5],
  ['14-3/4', 9.5, 3, '7-5/8" REG', 7.5], ['16', 9.5, 3, '7-5/8" REG', 7.5], ['17-1/2', 9.5, 3, '7-5/8" REG', 8],
  ['22', 9.5, 3, '7-5/8" REG', 8], ['26', 9.5, 3, '7-5/8" REG', 8.5],
  ['4-3/4', 3.5, 1.5, 'NC26 (2-3/8" IF)', 4], ['5-7/8', 4.125, 2, 'NC31 (2-7/8" IF)', 5], ['6-1/8', 4.125, 2, 'NC31 (2-7/8" IF)', 5],
  ['8-1/2', 6.25, 2.8125, 'NC46 (4" IF)', 6], ['12-1/4', 8.25, 2.8125, '6-5/8" REG', 7], ['16', 8, 2.8125, '6-5/8" REG', 7.5],
  ['17-1/2', 11, 3, '8-5/8" REG', 8.5], ['22', 11, 3, '8-5/8" REG', 8.5], ['26', 11, 3, '8-5/8" REG', 9], ['36', 9.5, 3, '7-5/8" REG', 9], ['36', 11, 3, '8-5/8" REG', 9.5],
];
const fracIn = (v) => { const w = Math.floor(v + 1e-9); const f = v - w; if (f < 1e-6) return String(w); const n = Math.round(f * 16); const g = (a, b) => (b ? g(b, a % b) : a); const d = g(n, 16); return `${w ? `${w}-` : ''}${n / d}/${16 / d}`; };
function stabilizerRows() {
  const out = [];
  for (const [hole, od, id, conn, len] of STAB_HOLES) {
    const body = `${fracIn(od)}" body`;
    const gauge = `Blade OD (gauge) ${hole} in; OD here is the body, ID the bore.`;
    out.push(toolRow('Stabilizer', `${hole}" near-bit stabilizer (${body})`, od, id, len, `${conn} box x box`, `Integral blade, bit box x box. ${gauge}`));
    out.push(toolRow('Stabilizer', `${hole}" string stabilizer (${body})`, od, id, len + 1, `${conn} box x pin`, `Integral blade. ${gauge}`));
    out.push(toolRow('Stabilizer', `${hole}" replaceable sleeve stabilizer (${body})`, od, id, len + 1, `${conn} box x pin`, `Sleeve type. ${gauge}`));
    out.push(toolRow('Stabilizer', `${hole}" 3-point roller reamer (${body})`, od, id, len + 2, `${conn} box x pin`, `Cutter OD (gauge) ${hole} in; OD here is the body.`));
  }
  return out;
}
// Rotary shouldered connections: [name, usual OD in, usual ID in].
const CONN = {
  NC26: ['NC26 (2-3/8" IF)', 3.375, 1.75], NC31: ['NC31 (2-7/8" IF)', 4.125, 2], NC38: ['NC38 (3-1/2" IF)', 4.75, 2.25], NC40: ['NC40 (4" FH)', 5.25, 2.25],
  NC46: ['NC46 (4" IF)', 6.25, 2.8125], NC50: ['NC50 (4-1/2" IF)', 6.625, 2.8125], FH55: ['5-1/2" FH', 7, 3], FH65: ['6-5/8" FH', 8, 3.25],
  R35: ['3-1/2" REG', 4.25, 1.5], R45: ['4-1/2" REG', 5.5, 2.25], R65: ['6-5/8" REG', 7.75, 2.8125], R75: ['7-5/8" REG', 9.5, 3], R85: ['8-5/8" REG', 11, 3],
};
const XO_PAIRS = [['NC26', 'NC31'], ['NC31', 'NC38'], ['NC31', 'R35'], ['NC38', 'NC40'], ['NC38', 'NC46'], ['NC38', 'NC50'], ['NC38', 'R35'], ['NC38', 'R45'],
  ['NC40', 'NC46'], ['NC46', 'NC50'], ['NC46', 'R45'], ['NC46', 'R65'], ['NC50', 'FH55'], ['NC50', 'FH65'], ['NC50', 'R45'], ['NC50', 'R65'], ['NC50', 'R75'],
  ['FH55', 'FH65'], ['FH55', 'R65'], ['FH55', 'R75'], ['FH65', 'R65'], ['FH65', 'R75'], ['R65', 'R75'], ['R65', 'R85'], ['R75', 'R85']];
const BODY_SIZES = [['3-1/8', 3.125, 1.25, '2-3/8" REG'], ['3-1/2', 3.5, 1.5, 'NC26 (2-3/8" IF)'], ['4-1/8', 4.125, 2, 'NC31 (2-7/8" IF)'],
  ['4-3/4', 4.75, 2.25, 'NC38 (3-1/2" IF)'], ['5', 5, 2.25, 'NC38 (3-1/2" IF)'], ['6-1/4', 6.25, 2.8125, 'NC46 (4" IF)'], ['6-1/2', 6.5, 2.8125, 'NC46 (4" IF)'],
  ['6-3/4', 6.75, 2.8125, 'NC50 (4-1/2" IF)'], ['7', 7, 2.8125, 'NC50 (4-1/2" IF)'], ['7-1/4', 7.25, 2.8125, '5-1/2" REG'], ['7-3/4', 7.75, 2.8125, '6-5/8" REG'],
  ['8', 8, 2.8125, '6-5/8" REG'], ['8-1/4', 8.25, 2.8125, '6-5/8" REG'], ['9', 9, 3, '7-5/8" REG'], ['9-1/2', 9.5, 3, '7-5/8" REG'], ['9-3/4', 9.75, 3, '7-5/8" REG'],
  ['10', 10, 3, '7-5/8" REG'], ['11', 11, 3, '8-5/8" REG'], ['11-1/4', 11.25, 3, '8-5/8" REG'], ['12', 12, 3, '8-5/8" REG']];
function crossoverRows() {
  const out = [];
  for (const [a, b] of XO_PAIRS) {
    const [na, oa, ia] = CONN[a]; const [nb, ob, ib] = CONN[b];
    const od = Math.max(oa, ob); const id = Math.min(ia, ib);
    const note = `OD of the larger connection (${fracIn(od)} in), bore of the smaller (${fracIn(id)} in).`;
    out.push(toolRow('Crossover', `Crossover sub ${na} box x ${nb} pin`, od, id, 3, `${na} box x ${nb} pin`, note));
    out.push(toolRow('Crossover', `Crossover sub ${na} pin x ${nb} box`, od, id, 3, `${na} pin x ${nb} box`, note));
  }
  for (const [l, od, id, conn] of BODY_SIZES) {
    out.push(toolRow('Crossover', `${l}" crossover sub (X/O), ${l}" body`, od, id, 3, `${conn} x per string`, `Body turned to ${l} in, the drill collar OD; connections per string.`));
  }
  return out;
}
// Drilling jars and accelerators: [OD label, OD in, ID in, connection, length ft].
const JAR_SIZES = [['3-3/8', 3.375, 1.5, 'NC26 (2-3/8" IF)', 25], ['4-1/4', 4.25, 2, 'NC31 (2-7/8" IF)', 29], ['4-3/4', 4.75, 2.25, 'NC38 (3-1/2" IF)', 31], ['6-1/4', 6.25, 2.75, 'NC46 (4" IF)', 31],
  ['6-1/2', 6.5, 2.75, 'NC46 (4" IF)', 31], ['6-3/4', 6.75, 2.75, 'NC50 (4-1/2" IF)', 32], ['7', 7, 2.75, 'NC50 (4-1/2" IF)', 32], ['7-3/4', 7.75, 3, '6-5/8" REG', 32], ['8', 8, 3, '6-5/8" REG', 32], ['9-1/2', 9.5, 3, '7-5/8" REG', 33]];
function jarRows() {
  const out = [];
  for (const [l, od, id, conn, len] of JAR_SIZES) {
    out.push(toolRow('Jar', `${l}" hydraulic drilling jar`, od, id, len, conn, 'Hydraulic, double acting.'));
    out.push(toolRow('Jar', `${l}" hydro-mechanical drilling jar`, od, id, len, conn, 'Hydraulic up, mechanical down.'));
    out.push(toolRow('Jar', `${l}" mechanical drilling jar`, od, id, len - 2, conn, 'Mechanical latch, set at surface.'));
    out.push(toolRow('Accelerator', `${l}" jar accelerator`, od, id, len - 1, conn, 'Placed above the jar.'));
  }
  return out;
}
// Subs and shock subs: [OD label, OD in, ID in, connection, shock sub length ft].
const SUB_SIZES = BODY_SIZES.map(([l, od, id, conn]) => [l, od, id, conn, od < 4.5 ? 10 : od < 6.5 ? 11 : od < 8 ? 12 : od < 10 ? 13 : 14]);
function subRows() {
  const out = [];
  for (const [l, od, id, conn, shock] of SUB_SIZES) {
    out.push(toolRow('Sub', `${l}" bit sub (box x box)`, od, id, 3, `${conn} box x bit box`, 'Bit box x box; bored for a float valve when ordered.'));
    out.push(toolRow('Float sub', `${l}" float sub (bored for float)`, od, id, 3, `${conn} box x pin`, 'Holds the float valve.'));
    out.push(toolRow('Sub', `${l}" circulating sub (ball drop)`, od, id, 4, `${conn} box x pin`, 'Ball / dart operated.'));
    out.push(toolRow('Sub', `${l}" multi-cycle circulating sub`, od, id, 6, `${conn} box x pin`, 'Opened and closed several times.'));
    out.push(toolRow('Sub', `${l}" saver sub`, od, id, 2, `${conn} box x pin`, ''));
    out.push(toolRow('Sub', `${l}" drill pipe filter sub`, od, id, 4, `${conn} box x pin`, 'Screen basket in the bore.'));
    out.push(toolRow('Sub', `${l}" pump-out sub`, od, id, 3, `${conn} box x pin`, ''));
    out.push(toolRow('UBHO sub', `${l}" orienting (UBHO) sub`, od, id, 3, `${conn} box x pin`, 'Universal bottom hole orienting sub.'));
    out.push(toolRow('Shock sub', `${l}" shock sub (drilling)`, od, id, shock, `${conn} box x pin`, 'Absorbs axial vibration; placed above the bit or near-bit stabilizer.'));
  }
  return out;
}
// ---------- Whipstocks, mills and UBHO subs (version 38) ----------
// Casing exits by casing size: [casing, weight range lb/ft, drift in (heaviest weight), whipstock OD in, window mill OD in,
// connection, running bore in, whipstock length ft (ramp and anchor)]. The mill is under the drift of the heaviest weight.
const WHIP_CASING = [
  ['4-1/2', '11.6-13.5', 3.795, 3.625, 3.75, '2-3/8" REG', 1, 14],
  ['5', '15-18', 4.151, 3.875, 4.125, '2-7/8" REG', 1, 15],
  ['5-1/2', '17-20', 4.653, 4.5, 4.625, '2-7/8" REG', 1.25, 16],
  ['7', '23-29', 6.059, 5.75, 6, '3-1/2" REG', 1.5, 20],
  ['7-5/8', '29.7-33.7', 6.64, 6.25, 6.625, '3-1/2" REG', 1.5, 21],
  ['9-5/8', '40-47', 8.525, 8, 8.5, '4-1/2" REG', 2, 24],
  ['9-5/8', '53.5', 8.379, 7.875, 8.375, '4-1/2" REG', 2, 24],
  ['10-3/4', '45.5-55.5', 9.604, 9, 9.5, '6-5/8" REG', 2.25, 25],
  ['13-3/8', '68-72', 12.191, 11.5, 12.125, '6-5/8" REG', 2.5, 30],
];
// Open-hole sidetracks: [hole, whipstock OD in, connection, running bore in, length ft].
const WHIP_OPEN = [['6-1/8', 5.5, '3-1/2" REG', 1.5, 18], ['8-1/2', 7.5, '4-1/2" REG', 2, 22], ['12-1/4', 11, '6-5/8" REG', 2.5, 28]];
const WHIP_NOTE = 'ID is the bore of the running / setting tool; the whipstock body is solid.';
function whipstockRows() {
  const out = [];
  for (const [c, wt, drift, wOd, mOd, conn, bore, len] of WHIP_CASING) {
    const cs = `${c}" ${wt} lb/ft casing`;
    const dr = `Drift ${fracIn(drift)} in.`;
    out.push(toolRow('Whipstock', `${cs} one-trip whipstock with window milling assembly (hydraulic set)`, mOd, bore, len + 15, conn,
      `Whipstock, hydraulic anchor and window / follow / watermelon mills run in one trip: set with pump pressure through the mills, then sheared off to mill the window. OD is the mill. ${dr}`));
    out.push(toolRow('Whipstock', `${cs} hydraulic-set whipstock (permanent anchor)`, wOd, bore, len, conn, `Anchor set with pump pressure; left in the well. ${dr} ${WHIP_NOTE}`));
    out.push(toolRow('Whipstock', `${cs} mechanical-set whipstock (bottom-trip anchor)`, wOd, bore, len, conn, `Set by weight on a bridge plug or packer below. ${dr} ${WHIP_NOTE}`));
    out.push(toolRow('Whipstock', `${cs} retrievable whipstock (hydraulic anchor)`, wOd, bore, len + 2, conn, `Pulled after the sidetrack with the retrieving hook. ${dr} ${WHIP_NOTE}`));
    out.push(toolRow('Whipstock', `${cs} whipstock with packer (hydraulic set, isolates below)`, wOd, bore, len + 5, conn, `Packer anchor seals the well below the window. ${dr} ${WHIP_NOTE}`));
    out.push(toolRow('Whipstock', `${cs} whipstock retrieving hook`, wOd - 0.25, bore, 5, conn, 'Engages the retrieving slot of a retrievable whipstock.'));
  }
  for (const [hole, od, conn, bore, len] of WHIP_OPEN) {
    out.push(toolRow('Whipstock', `${hole}" open-hole whipstock (cement / anchor supported)`, od, bore, len, conn, `Open-hole sidetrack. ${WHIP_NOTE}`));
  }
  return out;
}
// Mills by casing size (the window mill OD of WHIP_CASING), plus junk mills for open hole.
const MILL_OPEN = [['6-1/8', 6.125, '3-1/2" REG', 1.5], ['8-1/2', 8.5, '4-1/2" REG', 2], ['12-1/4', 12.25, '6-5/8" REG', 2.5], ['17-1/2', 17.5, '7-5/8" REG', 3]];
function millRows() {
  const out = []; const seen = new Set();
  for (const [c, wt, drift, , mOd, conn, bore] of WHIP_CASING) {
    const m = fracIn(mOd); if (seen.has(m)) continue; seen.add(m);
    const cs = `for ${c}" ${wt} lb/ft casing`;
    const dr = `Drift ${fracIn(drift)} in.`;
    out.push(toolRow('Mill', `${m}" window milling assembly (window + follow + watermelon mills) ${cs}`, mOd, bore, 15, conn, `Made-up assembly that cuts and dresses the casing window. ${dr}`));
    out.push(toolRow('Mill', `${m}" lead (window / starting) mill ${cs}`, mOd, bore, 2.5, conn, `Starts the window off the whipstock ramp. ${dr}`));
    out.push(toolRow('Mill', `${m}" follow mill ${cs}`, mOd, bore, 2.5, conn, `Lengthens the window behind the lead mill. ${dr}`));
    out.push(toolRow('Mill', `${m}" watermelon (string) mill ${cs}`, mOd, bore, 4, conn, `Dresses the window and the rat hole to full gauge. ${dr}`));
    out.push(toolRow('Mill', `${m}" taper mill ${cs}`, mOd, bore, 2.5, conn, `Opens collapsed or tight casing and dresses liner tops. ${dr}`));
    out.push(toolRow('Mill', `${m}" junk mill (flat bottom) ${cs}`, mOd, bore, 2, conn, `Grinds junk, packers and bridge plugs. ${dr}`));
    out.push(toolRow('Mill', `${m}" pilot mill ${cs}`, mOd, bore, 3, conn, `Mills casing, liner or washpipe from the top. ${dr}`));
    out.push(toolRow('Mill', `${fracIn(mOd - 0.5)}" section mill (expandable) for ${c}" casing`, mOd - 0.5, bore, 10, conn, `Opens to cut a section of ${c} in casing; OD here is the closed body. ${dr}`));
  }
  for (const [hole, od, conn, bore] of MILL_OPEN) {
    out.push(toolRow('Mill', `${hole}" junk mill (flat bottom), open hole`, od, bore, 2, conn, 'Grinds junk on bottom.'));
    out.push(toolRow('Mill', `${hole}" watermelon (string) mill, open hole`, od, bore, 4, conn, 'Reams ledges and dresses the hole.'));
  }
  return out;
}
// UBHO subs, by body size (the steel UBHO sub is in subRows).
function ubhoRows() {
  const out = [];
  for (const [l, od, id, conn] of BODY_SIZES) {
    out.push(toolRow('UBHO sub', `${l}" non-magnetic UBHO sub`, od, id, 3, `${conn} box x pin`, 'Non-magnetic universal bottom hole orienting sub, for a magnetic survey tool close above.'));
    out.push(toolRow('UBHO sub', `${l}" UBHO sub with float bore`, od, id, 3.5, `${conn} box x pin`, 'Orienting key sleeve and a bore for the float valve.'));
  }
  return out;
}
const millingToolRows = () => [...whipstockRows(), ...millRows(), ...ubhoRows()];
const extraToolRows = () => [...stabilizerRows(), ...crossoverRows(), ...jarRows(), ...subRows(), ...millingToolRows()];
// Groups of the "Add from the database" picker and the Drill String Master filter.
const TOOL_GROUPS = [['Stabilizer', 'Stabilizers', ['Stabilizer']], ['Crossover', 'Crossovers', ['Crossover']], ['Jar', 'Drilling jars', ['Jar', 'Accelerator']],
  ['Sub', 'Subs / shock subs', ['Sub', 'Shock sub', 'Float sub']], ['Whipstock', 'Whipstocks', ['Whipstock']], ['Mill', 'Milling assemblies / mills', ['Mill']],
  ['UBHO sub', 'UBHO subs', ['UBHO sub']]];

function toolRows() {
  const seen = new Set();
  return [...baseToolRows(), ...extraToolRows()].filter((r) => { if (seen.has(r.description)) return false; seen.add(r.description); return true; });
}
function baseToolRows() {
  const out = [];
  for (const [name, type, lengths, note] of TOOLS) {
    TOOL_SIZES.forEach(([label, od, id, conn], i) => {
      const odMm = od * IN; const idMm = id * IN;
      out.push({ component_type: type, description: `${label}" ${name}`, od_mm: odMm, id_mm: idMm, weight_kgm: (area(odMm) - area(idMm)) * STEEL,
        length_m: lengths[i] * 0.3048, connection: conn, category: 'Downhole tool', source: TOOLS_SOURCE,
        capacity_m3m: area(idMm), displacement_m3m: area(odMm) - area(idMm),
        notes: `Typical values; replace with the vendor's data sheet.${note ? ` ${note}` : ''}` });
    });
  }
  return out;
}

// ---------- Loading ----------
const DS_COLS = ['component_type', 'description', 'od_mm', 'id_mm', 'weight_kgm', 'length_m', 'connection', 'notes', 'category', 'capacity_m3m', 'displacement_m3m', 'source'];
const CS_COLS = ['description', 'grade', 'od_mm', 'weight_kgm', 'id_mm', 'wall_mm', 'drift_mm', 'connection', 'source', 'collapse_kpa', 'burst_kpa', 'body_yield_kn', 'joint_json', 'capacity_m3m', 'displacement_m3m'];
// Inserts a row that is not there yet; a row that is there gets only its empty fields filled. Returns 'added',
// 'filled' or null (nothing to do).
function upsert(db, table, cols, keySql, keyVals, x, user) {
  const ex = db._get(`SELECT * FROM ${table} WHERE ${keySql}`, keyVals);
  if (ex) {
    const fill = cols.filter((k) => (ex[k] === null || ex[k] === '') && x[k] !== null && x[k] !== undefined);
    if (!fill.length) return null;
    db.db.run(`UPDATE ${table} SET ${fill.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...fill.map((k) => x[k]), ex.id]);
    return 'filled';
  }
  db.db.run(`INSERT INTO ${table}(${cols.join(', ')}, status, created_by, updated_by) VALUES (${cols.map(() => '?').join(', ')}, 'Active', ?, ?)`,
    [...cols.map((k) => x[k] ?? null), user, user]);
  return 'added';
}
function tally(results) {
  return { added: results.filter((x) => x === 'added').length, filled: results.filter((x) => x === 'filled').length };
}
function loadDrillString(db, rows, user) {
  return tally(rows.map((x) => upsert(db, 'drillstring_master', DS_COLS, 'description = ?', [x.description], x, user)));
}
function loadCasing(db, rows, user) {
  return tally(rows.map((x) => upsert(db, 'casing_master', CS_COLS, "description = ? AND COALESCE(grade,'') = ?", [x.description, x.grade || ''], x, user)));
}
// The casing rows that came without a grade (API sizes added earlier) get the size's capacity and displacement.
function fillCasingVolumes(db) {
  db.db.run(`UPDATE casing_master SET capacity_m3m = 3.141592653589793 / 4 * (id_mm / 1000.0) * (id_mm / 1000.0),
    displacement_m3m = 3.141592653589793 / 4 * ((od_mm / 1000.0) * (od_mm / 1000.0) - (id_mm / 1000.0) * (id_mm / 1000.0))
    WHERE capacity_m3m IS NULL AND id_mm IS NOT NULL AND od_mm IS NOT NULL`);
  db.db.run(`UPDATE drillstring_master SET capacity_m3m = 3.141592653589793 / 4 * (id_mm / 1000.0) * (id_mm / 1000.0)
    WHERE capacity_m3m IS NULL AND id_mm IS NOT NULL`);
  db.db.run(`UPDATE drillstring_master SET displacement_m3m = 3.141592653589793 / 4 * ((od_mm / 1000.0) * (od_mm / 1000.0) - (id_mm / 1000.0) * (id_mm / 1000.0))
    WHERE displacement_m3m IS NULL AND id_mm IS NOT NULL AND od_mm IS NOT NULL`);
  db.db.run(`UPDATE drillstring_master SET category = CASE WHEN component_type IN ('Drill pipe','HWDP','Drill collar') THEN 'Tubular' ELSE 'Downhole tool' END
    WHERE category IS NULL`);
}

// Version 22: the new columns, the SI unit of pipe capacity, and the tubular database and downhole tools loaded.
function migrateV22(mdb) {
  mdb.db.exec(V22_SQL);
  const si = mdb._scalar("SELECT id FROM unit_profiles WHERE kind = 'si' AND builtin = 1");
  if (si) for (const [q, u] of SI_UNITS_V22) mdb.db.run('INSERT OR IGNORE INTO unit_profile_items(profile_id, quantity, unit) VALUES (?,?,?)', [si, q, u]);
  fillCasingVolumes(mdb);
  loadCasing(mdb, casingRows(), 'system');
  loadDrillString(mdb, tubularRows(), 'system');
  loadDrillString(mdb, toolRows(), 'system');
}

// Version 24: the stabilizer, crossover, drilling jar and sub databases.
function migrateV24(mdb) {
  loadDrillString(mdb, extraToolRows(), 'system');
}
const migrateV25 = migrateV24;
// Version 38: whipstocks, milling assemblies and UBHO subs. The orienting (UBHO) subs loaded earlier as "Sub" get
// their own type.
function migrateV38(mdb) {
  mdb.db.run("UPDATE drillstring_master SET component_type = 'UBHO sub' WHERE component_type = 'Sub' AND source = ? AND description LIKE '%orienting (UBHO) sub'", [TOOLS_SOURCE]);
  loadDrillString(mdb, millingToolRows(), 'system');
}

const methods = {
  // Loads the tubular database again (casing into the Casing Master; drill pipe, HWDP and drill collars into the
  // Drill String Master). Rows already there only have their empty fields filled.
  loadTubularDatabase() {
    return this._tx(() => {
      const c = loadCasing(this, casingRows(), this._user());
      const d = loadDrillString(this, tubularRows(), this._user());
      const res = { casing_added: c.added, casing_filled: c.filled, pipe_added: d.added, pipe_filled: d.filled };
      this._audit({ module: 'drillstring', action: 'load-tubular-database', entity: 'drillstring_master', details: res });
      return res;
    });
  },
  loadDownholeTools() {
    return this._tx(() => {
      const d = loadDrillString(this, toolRows(), this._user());
      this._audit({ module: 'drillstring', action: 'load-downhole-tools', entity: 'drillstring_master', details: d });
      return d;
    });
  },
  tubularDatabaseInfo() {
    return { casing: CASING.length, drill_pipe: DRILL_PIPE.length, hwdp: HWDP.length, drill_collars: DRILL_COLLARS.length, tools: toolRows().length,
      tubular_source: TUBULAR_SOURCE, tools_source: TOOLS_SOURCE };
  },
};
const perms = { loadTubularDatabase: 'edit', loadDownholeTools: 'edit', tubularDatabaseInfo: 'read' };

module.exports = { migrateV38, whipstockRows, millRows, ubhoRows, millingToolRows, TOOL_GROUPS, extraToolRows, stabilizerRows, crossoverRows, jarRows, subRows, migrateV24, migrateV25, BODY_SIZES, methods, perms, V22_SQL, SI_UNITS_V22, migrateV22, categoryOf, frac, odText, tubularRows, casingRows, toolRows, TUBULAR_TYPES, TUBULAR_SOURCE, TOOLS_SOURCE };
