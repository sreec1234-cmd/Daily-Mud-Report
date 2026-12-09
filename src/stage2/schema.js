'use strict';
// Migration v5: Stage 2 daily report, well geometry and drill string.
// Additive only. Canonical units as in Stage 1: diameters _mm, depths and lengths _m, weight per length _kgm,
// forces _kn, rates _mh (m/hr), areas _mm2.

const AUDIT = `
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  created_by  TEXT,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_by  TEXT,
  row_version INTEGER NOT NULL DEFAULT 1`;

const V5_SQL = `
CREATE TABLE casing_master (
  id          INTEGER PRIMARY KEY,
  description TEXT NOT NULL,
  od_mm       REAL NOT NULL,
  weight_kgm  REAL,
  id_mm       REAL,
  wall_mm     REAL,
  drift_mm    REAL,
  grade       TEXT,
  connection  TEXT,
  source      TEXT,
  status      TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Inactive')),
  import_batch_id INTEGER REFERENCES import_batches(id) ON DELETE SET NULL,${AUDIT}
);
CREATE UNIQUE INDEX ux_casing_master ON casing_master(description, COALESCE(grade,''));

CREATE TABLE drillstring_master (
  id             INTEGER PRIMARY KEY,
  component_type TEXT NOT NULL,
  description    TEXT NOT NULL,
  od_mm          REAL,
  id_mm          REAL,
  weight_kgm     REAL,
  tj_od_mm       REAL,
  tj_id_mm       REAL,
  length_m       REAL,
  connection     TEXT,
  manufacturer   TEXT,
  notes          TEXT,
  status         TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Inactive')),
  import_batch_id INTEGER REFERENCES import_batches(id) ON DELETE SET NULL,${AUDIT}
);
CREATE UNIQUE INDEX ux_drillstring_master ON drillstring_master(description);

-- A BHA / drill string configuration. well_id NULL = saved in the BHA Master (a template for any well).
CREATE TABLE bha (
  id          INTEGER PRIMARY KEY,
  well_id     INTEGER REFERENCES wells(id) ON DELETE CASCADE,
  bha_no      INTEGER,
  name        TEXT NOT NULL,
  hole_size_mm REAL,
  purpose     TEXT,
  status      TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Approved')),
  approved_at TEXT,
  approved_by TEXT,
  source      TEXT NOT NULL DEFAULT 'manual',
  source_file TEXT,
  copied_from INTEGER REFERENCES bha(id) ON DELETE SET NULL,
  import_batch_id INTEGER REFERENCES import_batches(id) ON DELETE SET NULL,
  notes       TEXT,${AUDIT}
);
CREATE TABLE bha_components (
  id             INTEGER PRIMARY KEY,
  bha_id         INTEGER NOT NULL REFERENCES bha(id) ON DELETE CASCADE,
  seq            INTEGER NOT NULL,
  component_type TEXT NOT NULL,
  description    TEXT NOT NULL,
  master_id      INTEGER REFERENCES drillstring_master(id) ON DELETE SET NULL,
  serial_no      TEXT,
  od_mm          REAL,
  id_mm          REAL,
  tj_od_mm       REAL,
  tj_id_mm       REAL,
  weight_kgm     REAL,
  length_m       REAL,
  quantity       INTEGER NOT NULL DEFAULT 1,
  fill_to_surface INTEGER NOT NULL DEFAULT 0,
  connection     TEXT,
  notes          TEXT
);
CREATE INDEX idx_bha_components ON bha_components(bha_id, seq);

-- Stage 2 sections of a daily report (one row per report).
CREATE TABLE report_s2 (
  report_id      INTEGER PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  dmr_no         TEXT,
  report_time    TEXT,
  engineer1_id   INTEGER REFERENCES personnel(id) ON DELETE SET NULL,
  engineer2_id   INTEGER REFERENCES personnel(id) ON DELETE SET NULL,
  operator_rep   TEXT,
  contractor_rep TEXT,
  activity       TEXT,
  md_m           REAL,
  tvd_m          REAL,
  inc_deg        REAL,
  azi_deg        REAL,
  interval_id    INTEGER,
  interval_label TEXT,
  formation      TEXT,
  npt_hours      REAL,
  bha_id         INTEGER REFERENCES bha(id) ON DELETE SET NULL,
  bit_depth_m    REAL,
  wob_min_kn     REAL, wob_max_kn REAL,
  rpm_min        REAL, rpm_max REAL,
  rop_min_mh     REAL, rop_max_mh REAL,
  drilling_hours REAL,
  rot_weight_kn  REAL,
  so_weight_kn   REAL,
  pu_weight_kn   REAL,
  validated_at   TEXT,
  validated_by   TEXT,
  validation_json TEXT,${AUDIT}
);
CREATE TABLE report_casing (
  id          INTEGER PRIMARY KEY,
  report_id   INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,
  casing_master_id INTEGER REFERENCES casing_master(id) ON DELETE SET NULL,
  description TEXT NOT NULL,
  od_mm       REAL,
  weight_kgm  REAL,
  id_mm       REAL,
  grade       TEXT,
  top_md_m    REAL,
  shoe_md_m   REAL,
  liner       INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE report_openhole (
  report_id    INTEGER PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  hole_size_mm REAL,
  start_md_m   REAL,
  end_md_m     REAL,
  washout_pct  REAL
);
CREATE TABLE report_bit (
  report_id    INTEGER PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  bit_no       TEXT,
  manufacturer TEXT,
  bit_type     TEXT,
  iadc_code    TEXT,
  serial_no    TEXT,
  size_mm      REAL,
  nozzles_json TEXT,
  tfa_mm2      REAL,
  depth_in_m   REAL,
  depth_out_m  REAL,
  hours        REAL,
  dull_grade   TEXT
);
CREATE TABLE report_time (
  id          INTEGER PRIMARY KEY,
  report_id   INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,
  from_time   TEXT,
  to_time     TEXT,
  hours       REAL,
  category    TEXT,
  description TEXT,
  npt         INTEGER NOT NULL DEFAULT 0
);
`;

// Units for the quantities added with Stage 2, for the built-in SI profile (the Oilfield profile takes the defaults).
const SI_UNITS = [['force', 'kN'], ['linear_weight', 'kg/m'], ['rotary_speed', 'rpm'], ['area', 'mm2'], ['time_hours', 'hr']];

// API 5CT casing: plain-end weight class, OD and nominal wall (inches). ID = OD - 2 × wall.
// Drift (API 5CT): ID - 1/8" up to 9-5/8", ID - 5/32" for 10-3/4" to 13-3/8", ID - 3/16" for 16" and over.
const API_CASING = [
  ['4-1/2"', 4.5, [[11.6, 0.250], [13.5, 0.290]]],
  ['5-1/2"', 5.5, [[17, 0.304], [20, 0.361], [23, 0.415]]],
  ['7"', 7, [[23, 0.317], [26, 0.362], [29, 0.408], [32, 0.453], [35, 0.498]]],
  ['9-5/8"', 9.625, [[36, 0.352], [40, 0.395], [43.5, 0.435], [47, 0.472], [53.5, 0.545]]],
  ['10-3/4"', 10.75, [[45.5, 0.400], [51, 0.450], [55.5, 0.495]]],
  ['13-3/8"', 13.375, [[54.5, 0.380], [61, 0.430], [68, 0.480], [72, 0.514]]],
  ['16"', 16, [[65, 0.375], [75, 0.438], [84, 0.495]]],
  ['18-5/8"', 18.625, [[87.5, 0.435]]],
  ['20"', 20, [[94, 0.438]]],
];

// Schema v6: mud properties of a daily report (section 2.10). The checks are kept as JSON (inputs only, canonical
// units); every calculated value is worked out again from them by src/services/mudcalc.js.
const V6_SQL = `
CREATE TABLE report_mud (
  report_id   INTEGER PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  fluid_type  TEXT NOT NULL DEFAULT 'OBM',
  salt_type   TEXT NOT NULL DEFAULT 'CaCl2',
  base_sg     REAL,
  lgs_sg      REAL,
  hgs_sg      REAL,
  rheo_model  TEXT NOT NULL DEFAULT 'bingham',
  checks_json TEXT NOT NULL DEFAULT '[]',
  updated_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_by  TEXT
);
`;
const SI_UNITS_V6 = [['cake_thickness', 'mm'], ['titration', 'mL'], ['consistency', 'Pa.s^n']];

module.exports = { V5_SQL, V6_SQL, SI_UNITS, SI_UNITS_V6, API_CASING };
