'use strict';
// Master database for the daily mud report app.
// Uses sql.js (SQLite compiled to WebAssembly) so there is nothing native to
// compile on Windows. The whole database lives in one .db file that is written
// atomically after every change.

const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const { migrateV2, migrateV3, migrateV4, migrateV5, migrateV6, migrateV7, migrateV8, migrateV9, migrateV10, migrateV11, migrateV12, migrateV13, migrateV14, migrateV15, migrateV16, migrateV17, migrateV18, migrateV19, migrateV20, migrateV21, migrateV22, migrateV23, migrateV24, migrateV25, migrateV26, migrateV27, migrateV28, migrateV29, migrateV30, migrateV31 } = require('./stage1/core');

const SCHEMA_VERSION = 41;
// Whole mud received in 14.0 Fluid inventory is part of the daily cost.
const { FLUID_COST_SQL } = require('./stage2/reportfluids');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS rigs (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  contractor TEXT,
  notes      TEXT
);

CREATE TABLE IF NOT EXISTS wells (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  field      TEXT,
  operator   TEXT,
  rig_id     INTEGER REFERENCES rigs(id) ON DELETE SET NULL,
  well_type  TEXT,
  spud_date  TEXT,
  engineers  TEXT,
  notes      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS sections (
  id          INTEGER PRIMARY KEY,
  well_id     INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  hole_size   TEXT NOT NULL,
  casing_size TEXT,
  mud_system  TEXT,
  start_depth REAL,
  end_depth   REAL,
  start_date  TEXT,
  end_date    TEXT,
  sort        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS products (
  id         INTEGER PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name       TEXT NOT NULL,
  category   TEXT,
  unit       TEXT,
  unit_size  TEXT,
  unit_price REAL NOT NULL DEFAULT 0,
  sg         REAL,
  supplier   TEXT,
  active     INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS reports (
  id          INTEGER PRIMARY KEY,
  well_id     INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  report_no   INTEGER NOT NULL,
  report_date TEXT NOT NULL,
  section_id  INTEGER REFERENCES sections(id) ON DELETE SET NULL,
  md          REAL,
  tvd         REAL,
  activity    TEXT,
  mud_type    TEXT,
  engineer    TEXT,
  remarks     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE (well_id, report_no),
  UNIQUE (well_id, report_date)
);

CREATE TABLE IF NOT EXISTS mud_checks (
  id        INTEGER PRIMARY KEY,
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  seq       INTEGER NOT NULL,
  time TEXT, source TEXT, depth REAL, flowline_temp REAL,
  mw REAL, fv REAL,
  r600 REAL, r300 REAL, r200 REAL, r100 REAL, r6 REAL, r3 REAL,
  pv REAL, yp REAL, gel10s REAL, gel10m REAL, gel30m REAL,
  api_fl REAL, hthp_fl REAL, hthp_temp REAL, cake REAL,
  ph REAL, pm REAL, pf REAL, mf REAL,
  cl REAL, ca REAL, hardness REAL, mbt REAL, sand REAL,
  solids REAL, oil REAL, water REAL, es REAL, owr TEXT,
  lgs REAL, hgs REAL
);

CREATE TABLE IF NOT EXISTS volumes (
  report_id     INTEGER PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  active        REAL, reserve REAL, hole REAL,
  built         REAL, received REAL, dumped REAL,
  loss_downhole REAL, loss_surface REAL, loss_sce REAL,
  remarks       TEXT
);

CREATE TABLE IF NOT EXISTS product_usage (
  id         INTEGER PRIMARY KEY,
  report_id  INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  received   REAL NOT NULL DEFAULT 0,
  used       REAL NOT NULL DEFAULT 0,
  returned   REAL NOT NULL DEFAULT 0,
  unit_price REAL,
  UNIQUE (report_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_reports_well ON reports(well_id, report_date);
CREATE INDEX IF NOT EXISTS idx_usage_product ON product_usage(product_id);
`;

const CHECK_FIELDS = [
  'time', 'source', 'depth', 'flowline_temp', 'mw', 'fv',
  'r600', 'r300', 'r200', 'r100', 'r6', 'r3', 'pv', 'yp',
  'gel10s', 'gel10m', 'gel30m', 'api_fl', 'hthp_fl', 'hthp_temp', 'cake',
  'ph', 'pm', 'pf', 'mf', 'cl', 'ca', 'hardness', 'mbt', 'sand',
  'solids', 'oil', 'water', 'es', 'owr', 'lgs', 'hgs',
];
const VOLUME_FIELDS = [
  'active', 'reserve', 'hole', 'built', 'received', 'dumped',
  'loss_downhole', 'loss_surface', 'loss_sce', 'remarks',
];
const WELL_FIELDS = ['name', 'field', 'operator', 'well_type', 'spud_date', 'engineers', 'notes'];
const SECTION_FIELDS = ['hole_size', 'casing_size', 'mud_system', 'start_depth', 'end_depth', 'start_date', 'end_date'];
const PRODUCT_FIELDS = ['code', 'name', 'category', 'unit', 'unit_size', 'unit_price', 'sg', 'supplier', 'active'];
const REPORT_FIELDS = ['report_no', 'report_date', 'section_id', 'md', 'tvd', 'activity', 'mud_type', 'engineer', 'remarks'];

const DEFAULT_SETTINGS = {
  company: '',
  mw_unit: 'pcf',
  depth_unit: 'ft',
  volume_unit: 'bbl',
  currency: 'USD',
};

// Generic starter list so the product screen is not empty on first run.
// Prices are left at 0 for the user to fill in from their own contract.
const STARTER_PRODUCTS = [
  ['BAR', 'Barite', 'Weighting agent', 'sack', '100 lb'],
  ['CAC', 'Calcium carbonate (fine)', 'Weighting / bridging', 'sack', '25 kg'],
  ['BEN', 'Bentonite', 'Viscosifier', 'sack', '100 lb'],
  ['XC', 'Xanthan gum polymer', 'Viscosifier', 'sack', '25 kg'],
  ['PAC-R', 'PAC regular', 'Fluid loss', 'sack', '25 kg'],
  ['PAC-L', 'PAC low viscosity', 'Fluid loss', 'sack', '25 kg'],
  ['STR', 'Modified starch', 'Fluid loss', 'sack', '25 kg'],
  ['NAOH', 'Caustic soda', 'Alkalinity', 'sack', '25 kg'],
  ['LIME', 'Lime', 'Alkalinity', 'sack', '25 kg'],
  ['KCL', 'Potassium chloride', 'Inhibitor', 'sack', '50 kg'],
  ['NACL', 'Sodium chloride', 'Salt', 'sack', '50 kg'],
  ['SODA', 'Soda ash', 'Calcium treatment', 'sack', '50 kg'],
  ['BICARB', 'Sodium bicarbonate', 'Calcium treatment', 'sack', '25 kg'],
  ['GLYCOL', 'Polyglycol', 'Inhibitor', 'drum', '208 L'],
  ['LUBE', 'Lubricant', 'Lubricant', 'drum', '208 L'],
  ['DEF', 'Defoamer', 'Defoamer', 'pail', '20 L'],
  ['BIO', 'Biocide', 'Biocide', 'pail', '20 L'],
  ['MICA-F', 'Mica fine', 'LCM', 'sack', '25 kg'],
  ['NUT-M', 'Nut plug medium', 'LCM', 'sack', '25 kg'],
  ['FIBER', 'Cellulose fiber', 'LCM', 'sack', '25 kg'],
];

const isBlank = (v) => v === undefined || v === null || v === '';
const num = (v) => (isBlank(v) || Number.isNaN(Number(v)) ? null : Number(v));
const round = (v, d = 2) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);

// PV = θ600 − θ300, YP = θ300 − PV (Bingham plastic, lb/100ft²).
function calcRheology(check) {
  const r600 = num(check.r600);
  const r300 = num(check.r300);
  const out = { ...check };
  if (r600 !== null && r300 !== null) {
    const pv = r600 - r300;
    if (isBlank(check.pv)) out.pv = pv;
    if (isBlank(check.yp)) out.yp = r300 - pv;
  }
  return out;
}

class MudDatabase {
  constructor(SQL, file, data) {
    this.SQL = SQL;
    this.file = file;
    this.db = data ? new SQL.Database(data) : new SQL.Database();
    this.db.run('PRAGMA foreign_keys = ON;');
    this.db.run(SCHEMA);
    this._migrate();
    this._inTx = false;
  }

  static async open(file) {
    const SQL = await initSqlJs();
    const data = file && fs.existsSync(file) ? fs.readFileSync(file) : null;
    if (data) {
      // Copy the file before any schema upgrade, so a failed upgrade never costs field data.
      const probe = new SQL.Database(data);
      const v = probe.exec('PRAGMA user_version')[0].values[0][0];
      probe.close();
      if (v < SCHEMA_VERSION) {
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
        fs.copyFileSync(file, `${file}.v${v}-backup-${stamp}`);
      }
    }
    const mdb = new MudDatabase(SQL, file, data);
    if (data && mdb._migrated) mdb.save();
    if (!data) mdb.save();
    return mdb;
  }

  _migrate() {
    const v = this._scalar('PRAGMA user_version');
    if (v < 1) {
      for (const [k, val] of Object.entries(DEFAULT_SETTINGS)) {
        this.db.run('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)', [k, val]);
      }
      if (this._scalar('SELECT COUNT(*) FROM products') === 0) {
        for (const [code, name, category, unit, size] of STARTER_PRODUCTS) {
          this.db.run(
            'INSERT INTO products(code, name, category, unit, unit_size, unit_price) VALUES (?,?,?,?,?,0)',
            [code, name, category, unit, size]
          );
        }
      }
    }
    if (v < 2) {
      // Stage 1 well setup tables, in one transaction: all or nothing.
      this.db.run('BEGIN');
      try {
        migrateV2(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 2 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 3) {
      // Pit fluid colours, engineers master, survey / mud programme / OBM price details. All or nothing.
      this.db.run('BEGIN');
      try {
        migrateV3(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 3 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 4) {
      // Engineers' monthly rota; import history lines that can be deleted. All or nothing.
      this.db.run('BEGIN');
      try {
        migrateV4(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 4 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 5) {
      // Stage 2: casing and drill string masters, BHA configurations, report geometry / bit / parameters / time.
      this.db.run('BEGIN');
      try {
        migrateV5(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 5 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 6) {
      // Daily report 2.10: mud properties by fluid type, salt of the water phase and rheological model.
      this.db.run('BEGIN');
      try {
        migrateV6(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 6 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 7) {
      // Actual directional survey (compared with the planned survey).
      this.db.run('BEGIN');
      try {
        migrateV7(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 7 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 8) {
      // Daily report mud pumps: the SPM of each configured pump and the flow rate worked out from it.
      this.db.run('BEGIN');
      try {
        migrateV8(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 8 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 9) {
      // Mud cleaner screens and daily report 12.0 solids control equipment.
      this.db.run('BEGIN');
      try {
        migrateV9(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 9 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 10) {
      // Daily report 13.0 product inventory transactions; pack size of products.
      this.db.run('BEGIN');
      try {
        migrateV10(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 10 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 11) {
      // Daily report 14.0 fluid inventory transactions and measured volumes.
      this.db.run('BEGIN');
      try {
        migrateV11(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 11 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 12) {
      // 14.0 fluid inventory: fluid master and price on the lines, calculated hole volume and the pit filling the hole.
      this.db.run('BEGIN');
      try {
        migrateV12(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 12 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 13) {
      // RECAP: product consumption and fluid lines linked to a hole section.
      this.db.run('BEGIN');
      try {
        migrateV13(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 13 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 14) {
      // 15.0 Product concentration: calculation method and unit of each product of a well.
      this.db.run('BEGIN');
      try {
        migrateV14(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 14 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 15) {
      // Transaction history: the undo log of the 13.0 and 14.0 lines.
      this.db.run('BEGIN');
      try {
        migrateV15(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 15 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 16) {
      // 16.0 Hydraulics: the inputs and results of each report.
      this.db.run('BEGIN');
      try {
        migrateV16(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 16 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 17) {
      // 14.0 tank roles and receipts split over tanks; 10.0 weighting and additional properties.
      this.db.run('BEGIN');
      try {
        migrateV17(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 17 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 18) {
      // 2.0 cemented casing, 3.1 fluids other than mud over depth intervals, 14.0 concentrations of whole mud received.
      this.db.run('BEGIN');
      try {
        migrateV18(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 18 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 19) {
      // GENERATE DMR: project ID, treatment, comments, pump pressure, BHCT, engineering and services per report.
      this.db.run('BEGIN');
      try {
        migrateV19(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 19 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 20) {
      // 13.0 consumption into the Active or Reserve system, split over its tanks; well logos for the DMR header.
      this.db.run('BEGIN');
      try {
        migrateV20(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 20 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 21) {
      // 14.0 equalized tanks.
      this.db.run('BEGIN');
      try {
        migrateV21(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 21 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 22) {
      // Tubular database (casing ratings, drill pipe, HWDP, drill collars) and the downhole tools library.
      this.db.run('BEGIN');
      try {
        migrateV22(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 22 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 23) {
      // Mud pit role: Active, Reserve or Storage, set on the Mud pit configuration (pit layouts imported from files).
      this.db.run('BEGIN');
      try {
        migrateV23(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 23 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 24) {
      // Mixing in 13.0 Product inventory and the stabilizer, crossover, jar and sub databases of the Drill String Master.
      this.db.run('BEGIN');
      try {
        migrateV24(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 24 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 25) {
      // More sizes in the stabilizer, crossover, jar and sub databases (crossovers and subs by drill collar OD, up to 12 in).
      this.db.run('BEGIN');
      try {
        migrateV25(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 25 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 26) {
      // Decimals of a well for costs and volumes (Well configuration → Decimal).
      this.db.run('BEGIN');
      try {
        migrateV26(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 26 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 27) {
      // The 17.0 remarks with their formatting (font, size, colour).
      this.db.run('BEGIN');
      try {
        migrateV27(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 27 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 28) {
      // A second fluid in 10.0 Mud properties.
      this.db.run('BEGIN');
      try {
        migrateV28(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 28 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 29) {
      // The hole filled from the Active or the Reserve system, with the tanks it is taken from.
      this.db.run('BEGIN');
      try {
        migrateV29(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 29 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 30) {
      // Date, time and user of each 14.0 line.
      this.db.run('BEGIN');
      try {
        migrateV30(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 30 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 31) {
      // 16.0 Hydraulics: surface equipment pressure loss.
      this.db.run('BEGIN');
      try {
        migrateV31(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 31 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 32) {
      // 5.0 BHA: the string pulled out of the hole.
      this.db.run('BEGIN');
      try {
        this.db.exec(require('./stage2/report2').V32_SQL);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 32 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 33) {
      // 14.0: the mud system conversion of a report (WBM → OBM / SBM).
      this.db.run('BEGIN');
      try {
        this.db.exec(require('./stage2/conversion').V33_SQL);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 33 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 34) {
      // 5.0 BHA without a quantity: each row keeps its whole length.
      this.db.run('BEGIN');
      try {
        this.db.exec(require('./stage2/drillstring').V34_SQL);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 34 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 35) {
      // 9.0 Drilling parameters: drilling torque and off-bottom torque.
      this.db.run('BEGIN');
      try {
        this.db.exec(require('./stage2/report2').V35_SQL);
        const si = this._scalar("SELECT id FROM unit_profiles WHERE kind = 'si' AND builtin = 1");
        if (si) this.db.run('INSERT OR IGNORE INTO unit_profile_items(profile_id, quantity, unit) VALUES (?,?,?)', [si, 'torque', 'kN.m']);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 35 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 36) {
      // 10.0 Mud properties: the optional LGS correction for calcium carbonate.
      this.db.run('BEGIN');
      try {
        this.db.exec(require('./stage2/mud').V36_SQL);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 36 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 37) {
      // Programme documents read for a well: the information kept chapter by chapter.
      this.db.run('BEGIN');
      try {
        this.db.exec(require('./stage1/progimport').V37_SQL);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 37 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 38) {
      // Drill String Master: whipstocks, milling assemblies and UBHO subs.
      this.db.run('BEGIN');
      try {
        require('./stage2/tubulars').migrateV38(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 38 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 39) {
      // Build 90: what the CaCO3 correction of 10.0 corrects (LGS % or LGS value), and the daily ME service rate.
      this.db.run('BEGIN');
      try {
        // Only the columns not there yet (a database set back to an older version keeps its columns).
        const has = (t, c) => this._all(`PRAGMA table_info(${t})`).some((x) => x.name === c);
        if (!has('report_mud', 'caco3_mode')) this.db.exec(require('./stage2/mud').V39_SQL);
        if (!has('report_dmr', 'me_rate')) this.db.exec(require('./stage2/dmr').V39_SQL);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 39 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 40) {
      // Build 91: monthly engineering charge, planned costs, and the edited specification of 10.0.
      this.db.run('BEGIN');
      try {
        require('./stage2/wellcost').migrateV40(this);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 40 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    if (v < 41) {
      // Build 98: what is typed on the monthly tickets.
      this.db.run('BEGIN');
      try {
        this.db.exec(require('./stage2/tickets').V41_SQL);
        this.db.run('COMMIT');
      } catch (err) {
        this.db.run('ROLLBACK');
        throw new Error(`Database upgrade to version 41 failed, nothing was changed: ${err.message}`);
      }
      this._migrated = true;
    }
    this.db.run(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }

  // ---------- low level helpers ----------
  _all(sql, params = []) {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      return rows;
    } finally {
      stmt.free();
    }
  }
  _get(sql, params = []) {
    return this._all(sql, params)[0] || null;
  }
  _scalar(sql, params = []) {
    const row = this._get(sql, params);
    return row ? Object.values(row)[0] : null;
  }
  _run(sql, params = []) {
    this.db.run(sql, params);
    return this._scalar('SELECT last_insert_rowid()');
  }
  _tx(fn) {
    if (this._inTx) return fn();
    this._inTx = true;
    this.db.run('BEGIN');
    try {
      const result = fn();
      this.db.run('COMMIT');
      this._inTx = false;
      this.save();
      return result;
    } catch (err) {
      this.db.run('ROLLBACK');
      this._inTx = false;
      throw err;
    }
  }

  // Write to a temp file then rename, so a crash never leaves a half-written db.
  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(this.db.export()));
    fs.renameSync(tmp, this.file);
  }

  backup(dest) {
    fs.writeFileSync(dest, Buffer.from(this.db.export()));
    return dest;
  }

  close() {
    this.db.close();
  }

  // ---------- settings ----------
  getSettings() {
    const out = { ...DEFAULT_SETTINGS };
    for (const r of this._all('SELECT key, value FROM settings')) out[r.key] = r.value;
    return out;
  }
  saveSettings(values) {
    return this._tx(() => {
      for (const [k, v] of Object.entries(values || {})) {
        if (!(k in DEFAULT_SETTINGS)) continue;
        this._run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [k, String(v ?? '')]);
      }
      return this.getSettings();
    });
  }

  // ---------- rigs ----------
  listRigs() {
    return this._all('SELECT * FROM rigs ORDER BY name');
  }
  _rigIdByName(name) {
    if (isBlank(name)) return null;
    const trimmed = String(name).trim();
    const row = this._get('SELECT id FROM rigs WHERE name = ?', [trimmed]);
    return row ? row.id : this._run('INSERT INTO rigs(name) VALUES (?)', [trimmed]);
  }

  // ---------- products ----------
  listProducts({ includeInactive = true } = {}) {
    return this._all(
      `SELECT * FROM products ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY category, name`
    );
  }
  saveProduct(p) {
    if (isBlank(p.code) || isBlank(p.name)) throw new Error('Product code and name are required.');
    const vals = {
      ...p,
      code: String(p.code).trim(),
      name: String(p.name).trim(),
      unit_price: num(p.unit_price) ?? 0,
      sg: num(p.sg),
      active: p.active === undefined ? 1 : p.active ? 1 : 0,
    };
    return this._tx(() => {
      const params = PRODUCT_FIELDS.map((f) => (isBlank(vals[f]) && f !== 'unit_price' ? null : vals[f]));
      if (p.id) {
        this._run(`UPDATE products SET ${PRODUCT_FIELDS.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`, [...params, p.id]);
        this._syncProduct(p.id);
        return p.id;
      }
      const id = this._run(`INSERT INTO products(${PRODUCT_FIELDS.join(', ')}) VALUES (${PRODUCT_FIELDS.map(() => '?').join(', ')})`, params);
      this._syncProduct(id);
      return id;
    });
  }
  // Keeps the Stage 1 product columns in step when the original product screen saves.
  _syncProduct(id) {
    this._run(`UPDATE products SET status = CASE WHEN active = 1 THEN 'Active' ELSE 'Inactive' END,
      category_id = (SELECT c.id FROM product_categories c WHERE c.name = products.category),
      packaging = COALESCE(packaging, unit_size), density_kgm3 = CASE WHEN sg IS NOT NULL THEN sg * 1000 ELSE density_kgm3 END,
      created_at = COALESCE(created_at, datetime('now','localtime')), updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1 WHERE id = ?`, [this._user(), id]);
    const cat = this._scalar('SELECT category FROM products WHERE id = ?', [id]);
    if (cat && !this._scalar('SELECT category_id FROM products WHERE id = ?', [id])) {
      this._run('INSERT OR IGNORE INTO product_categories(name) VALUES (?)', [cat]);
      this._run('UPDATE products SET category_id = (SELECT id FROM product_categories WHERE name = ?) WHERE id = ?', [cat, id]);
    }
    this._audit({ module: 'inventory', action: 'save-product', entity: 'products', entity_id: id });
  }

  deleteProduct(id) {
    return this._tx(() => {
      const used = this._scalar('SELECT COUNT(*) FROM product_usage WHERE product_id = ?', [id]);
      if (used > 0) {
        // Keep history intact: hide instead of deleting.
        this._run('UPDATE products SET active = 0 WHERE id = ?', [id]);
        return { deleted: false, deactivated: true };
      }
      this._run('DELETE FROM products WHERE id = ?', [id]);
      return { deleted: true, deactivated: false };
    });
  }

  // ---------- wells & sections ----------
  listWells() {
    return this._all(`
      SELECT w.*, r.name AS rig_name,
        (SELECT COUNT(*) FROM reports WHERE well_id = w.id) AS report_count,
        (SELECT MAX(report_date) FROM reports WHERE well_id = w.id) AS last_report_date
      FROM wells w LEFT JOIN rigs r ON r.id = w.rig_id
      ORDER BY COALESCE((SELECT MAX(report_date) FROM reports WHERE well_id = w.id), w.created_at) DESC, w.name`);
  }
  getWell(id) {
    const well = this._get('SELECT w.*, r.name AS rig_name FROM wells w LEFT JOIN rigs r ON r.id = w.rig_id WHERE w.id = ?', [id]);
    if (!well) return null;
    well.sections = this.listSections(id);
    return well;
  }
  listSections(wellId) {
    return this._all('SELECT * FROM sections WHERE well_id = ? ORDER BY sort, id', [wellId]);
  }
  saveWell(w) {
    if (isBlank(w.name)) throw new Error('Well name is required.');
    return this._tx(() => {
      const rigId = this._rigIdByName(w.rig_name);
      const vals = { ...w, name: String(w.name).trim() };
      const params = [...WELL_FIELDS.map((f) => (isBlank(vals[f]) ? null : vals[f])), rigId];
      const cols = [...WELL_FIELDS, 'rig_id'];
      let id = w.id;
      if (id) {
        this._run(`UPDATE wells SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...params, id]);
      } else {
        id = this._run(`INSERT INTO wells(${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, params);
        this._assignWellCode(id);
        this._initWellDefaults(id);
      }
      this._audit({ well_id: id, module: 'well', action: w.id ? 'update' : 'create', entity: 'wells', entity_id: id, details: { via: 'daily report well screen' } });
      if (Array.isArray(w.sections)) this._saveSections(id, w.sections);
      return id;
    });
  }
  _saveSections(wellId, sections) {
    const keep = [];
    sections.forEach((s, i) => {
      if (isBlank(s.hole_size)) return;
      const params = SECTION_FIELDS.map((f) => {
        if (['start_depth', 'end_depth'].includes(f)) return num(s[f]);
        return isBlank(s[f]) ? null : s[f];
      });
      if (s.id) {
        this._run(`UPDATE sections SET ${SECTION_FIELDS.map((f) => `${f} = ?`).join(', ')}, sort = ? WHERE id = ? AND well_id = ?`, [...params, i, s.id, wellId]);
        keep.push(s.id);
      } else {
        keep.push(this._run(`INSERT INTO sections(well_id, ${SECTION_FIELDS.join(', ')}, sort) VALUES (?, ${SECTION_FIELDS.map(() => '?').join(', ')}, ?)`, [wellId, ...params, i]));
      }
    });
    const placeholders = keep.map(() => '?').join(',') || 'NULL';
    this._run(`DELETE FROM sections WHERE well_id = ? AND id NOT IN (${placeholders})`, [wellId, ...keep]);
  }
  deleteWell(id) {
    return this._tx(() => {
      const w = this._get('SELECT name, well_code FROM wells WHERE id = ?', [id]);
      this._audit({ well_id: null, module: 'well', action: 'delete', entity: 'wells', entity_id: id, details: w });
      this._run('DELETE FROM wells WHERE id = ?', [id]);
      return true;
    });
  }

  // ---------- reports ----------
  listReports(wellId) {
    return this._all(`
      SELECT r.id, r.report_no, r.report_date, r.md, r.tvd, r.activity, r.mud_type, r.updated_at,
             s.hole_size,
             (SELECT mw FROM mud_checks WHERE report_id = r.id ORDER BY seq LIMIT 1) AS mw,
             (SELECT COALESCE(SUM(u.used * COALESCE(u.unit_price, p.unit_price)), 0)
                FROM product_usage u JOIN products p ON p.id = u.product_id WHERE u.report_id = r.id) + ${FLUID_COST_SQL('r.id')} AS daily_cost
      FROM reports r LEFT JOIN sections s ON s.id = r.section_id
      WHERE r.well_id = ?
      ORDER BY r.report_date DESC, r.report_no DESC`, [wellId]);
  }

  // Suggested values for a brand-new report: next number, next date, and the
  // header carried forward from the previous day.
  newReportTemplate(wellId) {
    const prev = this._get('SELECT * FROM reports WHERE well_id = ? ORDER BY report_date DESC, report_no DESC LIMIT 1', [wellId]);
    const today = new Date();
    let date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    if (prev) {
      const d = new Date(`${prev.report_date}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 1);
      date = d.toISOString().slice(0, 10);
    }
    const nextNo = (this._scalar('SELECT MAX(report_no) FROM reports WHERE well_id = ?', [wellId]) || 0) + 1;
    return {
      id: null,
      well_id: wellId,
      report_no: nextNo,
      report_date: date,
      section_id: prev ? prev.section_id : null,
      md: prev ? prev.md : null,
      tvd: prev ? prev.tvd : null,
      activity: '',
      mud_type: prev ? prev.mud_type : '',
      engineer: prev ? prev.engineer : '',
      remarks: '',
      checks: [],
      volumes: {},
      usage: [],
    };
  }

  getReport(id) {
    const report = this._get('SELECT * FROM reports WHERE id = ?', [id]);
    if (!report) return null;
    report.checks = this._all('SELECT * FROM mud_checks WHERE report_id = ? ORDER BY seq', [id]);
    report.volumes = this._get('SELECT * FROM volumes WHERE report_id = ?', [id]) || {};
    report.usage = this._all(`
      SELECT u.*, p.code, p.name, p.unit, p.unit_size, p.category,
             COALESCE(u.unit_price, p.unit_price) AS price
      FROM product_usage u JOIN products p ON p.id = u.product_id
      WHERE u.report_id = ? ORDER BY p.category, p.name`, [id]);
    const nav = this._get(`
      SELECT
        (SELECT id FROM reports WHERE well_id = ?1 AND (report_date < ?2 OR (report_date = ?2 AND report_no < ?3)) ORDER BY report_date DESC, report_no DESC LIMIT 1) AS prev_id,
        (SELECT id FROM reports WHERE well_id = ?1 AND (report_date > ?2 OR (report_date = ?2 AND report_no > ?3)) ORDER BY report_date, report_no LIMIT 1) AS next_id`,
      [report.well_id, report.report_date, report.report_no]);
    report.prev_id = nav.prev_id;
    report.next_id = nav.next_id;
    return report;
  }

  saveReport(r) {
    if (!r.well_id) throw new Error('A report must belong to a well.');
    if (isBlank(r.report_date)) throw new Error('Report date is required.');
    if (isBlank(r.report_no)) throw new Error('Report number is required.');
    return this._tx(() => {
      const clash = this._get(
        'SELECT report_no, report_date FROM reports WHERE well_id = ? AND id IS NOT ? AND (report_no = ? OR report_date = ?)',
        [r.well_id, r.id || null, Number(r.report_no), r.report_date]
      );
      if (clash) {
        throw new Error(`This well already has report #${clash.report_no} dated ${clash.report_date}. Each report needs its own number and date.`);
      }
      const vals = { ...r, report_no: Number(r.report_no), md: num(r.md), tvd: num(r.tvd), section_id: r.section_id ? Number(r.section_id) : null };
      const params = REPORT_FIELDS.map((f) => (isBlank(vals[f]) ? null : vals[f]));
      let id = r.id;
      if (id) {
        this._run(`UPDATE reports SET ${REPORT_FIELDS.map((f) => `${f} = ?`).join(', ')}, updated_at = datetime('now','localtime') WHERE id = ?`, [...params, id]);
      } else {
        id = this._run(`INSERT INTO reports(well_id, ${REPORT_FIELDS.join(', ')}) VALUES (?, ${REPORT_FIELDS.map(() => '?').join(', ')})`, [r.well_id, ...params]);
      }

      // Children are replaced wholesale: simple and always consistent.
      // Mud checks are replaced only when sent (the daily report window keeps them in section 2.10).
      if (Array.isArray(r.checks)) this._run('DELETE FROM mud_checks WHERE report_id = ?', [id]);
      (Array.isArray(r.checks) ? r.checks : []).forEach((raw, i) => {
        const c = calcRheology(raw);
        if (CHECK_FIELDS.every((f) => isBlank(c[f]))) return;
        const p = CHECK_FIELDS.map((f) => (['time', 'source', 'owr'].includes(f) ? (isBlank(c[f]) ? null : String(c[f])) : num(c[f])));
        this._run(`INSERT INTO mud_checks(report_id, seq, ${CHECK_FIELDS.join(', ')}) VALUES (?, ?, ${CHECK_FIELDS.map(() => '?').join(', ')})`, [id, i + 1, ...p]);
      });

      // Volumes are replaced only when sent (the daily report window keeps them in 14.0 Fluid inventory).
      if (r.volumes && typeof r.volumes === 'object') this._run('DELETE FROM volumes WHERE report_id = ?', [id]);
      const v = r.volumes && typeof r.volumes === 'object' ? r.volumes : {};
      if (!VOLUME_FIELDS.every((f) => isBlank(v[f]))) {
        const p = VOLUME_FIELDS.map((f) => (f === 'remarks' ? (isBlank(v[f]) ? null : v[f]) : num(v[f])));
        this._run(`INSERT INTO volumes(report_id, ${VOLUME_FIELDS.join(', ')}) VALUES (?, ${VOLUME_FIELDS.map(() => '?').join(', ')})`, [id, ...p]);
      }

      // Product lines are replaced only when sent (the daily report window keeps them in 13.0 Product inventory).
      if (Array.isArray(r.usage)) this._run('DELETE FROM product_usage WHERE report_id = ?', [id]);
      const seen = new Set();
      for (const u of Array.isArray(r.usage) ? r.usage : []) {
        const pid = Number(u.product_id);
        if (!pid || seen.has(pid)) continue;
        const rec = num(u.received) || 0;
        const used = num(u.used) || 0;
        const ret = num(u.returned) || 0;
        if (rec === 0 && used === 0 && ret === 0) continue;
        seen.add(pid);
        this._run('INSERT INTO product_usage(report_id, product_id, received, used, returned, unit_price) VALUES (?,?,?,?,?,?)', [id, pid, rec, used, ret, num(u.unit_price)]);
      }
      // Build 91: the monthly engineering charge gives the ME rate of the day (a new report gets its 18.0 lines).
      this._applyEngCharge(this._get('SELECT * FROM reports WHERE id = ?', [id]), { add: !r.id });
      return id;
    });
  }

  deleteReport(id) {
    return this._tx(() => {
      this._run('DELETE FROM reports WHERE id = ?', [id]);
      return true;
    });
  }

  // Stock and cost for every product on a well, as of a given report.
  // Opening = everything before this report; closing = opening + received − used − returned.
  inventory(wellId, reportId) {
    const ref = reportId ? this._get('SELECT report_date, report_no FROM reports WHERE id = ?', [reportId]) : null;
    const rows = this._all(`
      SELECT p.id AS product_id, p.code, p.name, p.unit, p.unit_size, p.category, p.unit_price, p.active,
        COALESCE(SUM(CASE WHEN ?2 IS NULL OR x.report_date < ?2 OR (x.report_date = ?2 AND x.report_no < ?3)
                          THEN x.received - x.used - x.returned END), 0) AS opening,
        COALESCE(SUM(CASE WHEN ?2 IS NULL OR x.report_date < ?2 OR (x.report_date = ?2 AND x.report_no <= ?3)
                          THEN x.used * COALESCE(x.unit_price, p.unit_price) END), 0) AS cum_cost,
        COALESCE(SUM(CASE WHEN ?2 IS NULL OR x.report_date < ?2 OR (x.report_date = ?2 AND x.report_no <= ?3)
                          THEN x.used END), 0) AS cum_used
      FROM products p
      LEFT JOIN (
        SELECT u.product_id, u.received, u.used, u.returned, u.unit_price, r.report_date, r.report_no
        FROM product_usage u JOIN reports r ON r.id = u.report_id
        WHERE r.well_id = ?1
      ) x ON x.product_id = p.id
      GROUP BY p.id
      ORDER BY p.category, p.name`, [wellId, ref ? ref.report_date : null, ref ? ref.report_no : null]);
    return rows.map((x) => ({ ...x, opening: round(x.opening, 3), cum_cost: round(x.cum_cost), cum_used: round(x.cum_used, 3) }));
  }

  // Everything the dashboard needs for one well, oldest report first.
  dashboard(wellId) {
    const well = this.getWell(wellId);
    if (!well) return null;
    const series = this._all(`
      SELECT r.id, r.report_no, r.report_date, r.md, r.tvd, r.activity, r.mud_type, s.hole_size,
             c.mw, c.fv, c.pv, c.yp, c.api_fl, c.ph, c.cl, c.gel10s, c.gel10m, c.solids, c.mbt,
             v.active, v.reserve, v.hole,
             COALESCE(v.loss_downhole, 0) + COALESCE(v.loss_surface, 0) + COALESCE(v.loss_sce, 0) AS losses,
             (SELECT COALESCE(SUM(u.used * COALESCE(u.unit_price, p.unit_price)), 0)
                FROM product_usage u JOIN products p ON p.id = u.product_id WHERE u.report_id = r.id) + ${FLUID_COST_SQL('r.id')} AS daily_cost
      FROM reports r
      LEFT JOIN sections s ON s.id = r.section_id
      LEFT JOIN mud_checks c ON c.report_id = r.id
           AND c.seq = (SELECT MAX(seq) FROM mud_checks WHERE report_id = r.id)
      LEFT JOIN volumes v ON v.report_id = r.id
      WHERE r.well_id = ?
      ORDER BY r.report_date, r.report_no`, [wellId]);
    let cum = 0;
    let cumLoss = 0;
    for (const row of series) {
      cum += row.daily_cost;
      cumLoss += row.losses;
      row.daily_cost = round(row.daily_cost);
      row.cum_cost = round(cum);
      row.cum_losses = round(cumLoss, 1);
    }
    const latest = series[series.length - 1] || null;
    const stock = latest
      ? this.inventory(wellId, latest.id).map((x) => {
          const today = this._get('SELECT received, used, returned FROM product_usage WHERE report_id = ? AND product_id = ?', [latest.id, x.product_id]);
          const closing = x.opening + (today ? today.received - today.used - today.returned : 0);
          return { ...x, closing: round(closing, 3), used_today: today ? today.used : 0 };
        }).filter((x) => x.closing !== 0 || x.cum_used !== 0)
      : [];
    return { well, series, latest, stock };
  }

  // Latest report of every well, for the overview.
  recentReports(limit = 10) {
    return this._all(`
      SELECT r.id, r.well_id, w.name AS well_name, rg.name AS rig_name, r.report_no, r.report_date, r.md, r.activity, r.updated_at
      FROM reports r JOIN wells w ON w.id = r.well_id LEFT JOIN rigs rg ON rg.id = w.rig_id
      ORDER BY r.updated_at DESC, r.id DESC LIMIT ?`, [limit]);
  }

  // Cumulative cost for a well up to and including a report.
  wellCostToDate(wellId, reportId) {
    const ref = this._get('SELECT report_date, report_no FROM reports WHERE id = ?', [reportId]);
    if (!ref) return 0;
    return round(this._scalar(`
      SELECT COALESCE(SUM(u.used * COALESCE(u.unit_price, p.unit_price)), 0)
      FROM product_usage u JOIN products p ON p.id = u.product_id JOIN reports r ON r.id = u.report_id
      WHERE r.well_id = ? AND (r.report_date < ? OR (r.report_date = ? AND r.report_no <= ?))`,
      [wellId, ref.report_date, ref.report_date, ref.report_no]) + this._scalar(`
      SELECT COALESCE(SUM(${FLUID_COST_SQL('r.id')}), 0) FROM reports r
      WHERE r.well_id = ? AND (r.report_date < ? OR (r.report_date = ? AND r.report_no <= ?))`,
      [wellId, ref.report_date, ref.report_date, ref.report_no]));
  }
}

require('./stage1').install(MudDatabase);

module.exports = { MudDatabase, calcRheology, CHECK_FIELDS, VOLUME_FIELDS, STARTER_PRODUCTS };
