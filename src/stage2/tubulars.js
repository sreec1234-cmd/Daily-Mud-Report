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
function toolRows() {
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

module.exports = { methods, perms, V22_SQL, SI_UNITS_V22, migrateV22, categoryOf, frac, odText, tubularRows, casingRows, toolRows, TUBULAR_TYPES, TUBULAR_SOURCE, TOOLS_SOURCE };
