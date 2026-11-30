'use strict';
// Migration v2: Stage 1 well setup and master configuration.
// Additive only: existing tables gain columns, nothing is renamed or dropped.
// All engineering values are stored in canonical SI units (see services/units.js);
// column suffixes name the unit (_m, _mm, _kgm3, _m3, _m3min, _kpa, _c, _pa, _mpas).

const AUDIT = `
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  created_by  TEXT,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_by  TEXT,
  row_version INTEGER NOT NULL DEFAULT 1`;

// One revision header shape, shared by every revisioned dataset.
const REVISION = `
  revision_no INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Approved','Superseded')),
  title       TEXT,
  source      TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('imported','manual','extracted','copied')),
  import_batch_id INTEGER REFERENCES import_batches(id) ON DELETE SET NULL,
  notes       TEXT,
  approved_by TEXT,
  approved_at TEXT,
  superseded_at TEXT,${AUDIT}`;

const V2_SQL = `
-- ---------- people and access ----------
CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name     TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  active        INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,${AUDIT}
);
CREATE TABLE roles (
  id   INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT
);
CREATE TABLE user_roles (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL REFERENCES roles(id),
  PRIMARY KEY (user_id, role_id)
);
CREATE TABLE clients (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  country TEXT,
  notes   TEXT,
  deleted_at TEXT,${AUDIT}
);
CREATE TABLE contractors (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  notes   TEXT,
  deleted_at TEXT,${AUDIT}
);
CREATE TABLE personnel (
  id        INTEGER PRIMARY KEY,
  full_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  position  TEXT,
  company   TEXT,
  email     TEXT,
  phone     TEXT,
  user_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  active    INTEGER NOT NULL DEFAULT 1,${AUDIT}
);

-- ---------- existing tables, extended ----------
ALTER TABLE rigs ADD COLUMN contractor_id INTEGER REFERENCES contractors(id);
ALTER TABLE rigs ADD COLUMN rig_type TEXT;
ALTER TABLE rigs ADD COLUMN environment TEXT;
ALTER TABLE rigs ADD COLUMN active INTEGER NOT NULL DEFAULT 1;

ALTER TABLE wells ADD COLUMN well_code TEXT;
ALTER TABLE wells ADD COLUMN well_number TEXT;
ALTER TABLE wells ADD COLUMN client_id INTEGER REFERENCES clients(id);
ALTER TABLE wells ADD COLUMN contractor_id INTEGER REFERENCES contractors(id);
ALTER TABLE wells ADD COLUMN location TEXT;
ALTER TABLE wells ADD COLUMN country TEXT;
ALTER TABLE wells ADD COLUMN contract_ref TEXT;
ALTER TABLE wells ADD COLUMN environment TEXT;
ALTER TABLE wells ADD COLUMN planned_spud_date TEXT;
ALTER TABLE wells ADD COLUMN planned_td_m REAL;
ALTER TABLE wells ADD COLUMN status TEXT NOT NULL DEFAULT 'Planned';
ALTER TABLE wells ADD COLUMN engineer_id INTEGER REFERENCES personnel(id);
ALTER TABLE wells ADD COLUMN unit_profile_id INTEGER REFERENCES unit_profiles(id);
ALTER TABLE wells ADD COLUMN setup_status TEXT NOT NULL DEFAULT 'Draft';
ALTER TABLE wells ADD COLUMN setup_approved_at TEXT;
ALTER TABLE wells ADD COLUMN setup_approved_by TEXT;
ALTER TABLE wells ADD COLUMN legacy_units TEXT;
ALTER TABLE wells ADD COLUMN duplicated_from INTEGER REFERENCES wells(id);
ALTER TABLE wells ADD COLUMN archived_at TEXT;
ALTER TABLE wells ADD COLUMN created_by TEXT;
ALTER TABLE wells ADD COLUMN updated_at TEXT;
ALTER TABLE wells ADD COLUMN updated_by TEXT;
ALTER TABLE wells ADD COLUMN row_version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE products ADD COLUMN description TEXT;
ALTER TABLE products ADD COLUMN category_id INTEGER REFERENCES product_categories(id);
ALTER TABLE products ADD COLUMN product_group TEXT;
ALTER TABLE products ADD COLUMN density_kgm3 REAL;
ALTER TABLE products ADD COLUMN packaging TEXT;
ALTER TABLE products ADD COLUMN consumption_unit TEXT;
ALTER TABLE products ADD COLUMN currency TEXT;
ALTER TABLE products ADD COLUMN status TEXT NOT NULL DEFAULT 'Active';
ALTER TABLE products ADD COLUMN created_at TEXT;
ALTER TABLE products ADD COLUMN updated_at TEXT;
ALTER TABLE products ADD COLUMN updated_by TEXT;
ALTER TABLE products ADD COLUMN import_batch_id INTEGER;
ALTER TABLE products ADD COLUMN row_version INTEGER NOT NULL DEFAULT 1;

-- ---------- governance ----------
CREATE TABLE import_files (
  id            INTEGER PRIMARY KEY,
  well_id       INTEGER REFERENCES wells(id) ON DELETE SET NULL,
  module        TEXT NOT NULL,
  original_name TEXT NOT NULL,
  stored_path   TEXT,
  sha256        TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL,
  uploaded_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  uploaded_by   TEXT
);
CREATE TABLE import_batches (
  id          INTEGER PRIMARY KEY,
  well_id     INTEGER REFERENCES wells(id) ON DELETE SET NULL,
  module      TEXT NOT NULL,
  file_id     INTEGER REFERENCES import_files(id) ON DELETE SET NULL,
  sheet_name  TEXT,
  header_row  INTEGER,
  mapping     TEXT,
  status      TEXT NOT NULL CHECK (status IN ('committed','failed','undone')),
  total_records      INTEGER NOT NULL DEFAULT 0,
  imported_records   INTEGER NOT NULL DEFAULT 0,
  updated_records    INTEGER NOT NULL DEFAULT 0,
  rejected_records   INTEGER NOT NULL DEFAULT 0,
  duplicate_records  INTEGER NOT NULL DEFAULT 0,
  missing_mandatory  INTEGER NOT NULL DEFAULT 0,
  validation_errors  INTEGER NOT NULL DEFAULT 0,
  target_table TEXT,
  target_id    INTEGER,
  undo_data    TEXT,
  undone_at    TEXT,
  message      TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  created_by   TEXT
);
CREATE TABLE import_rows_rejected (
  id       INTEGER PRIMARY KEY,
  batch_id INTEGER NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  row_no   INTEGER NOT NULL,
  reasons  TEXT NOT NULL,
  data     TEXT
);
CREATE TABLE audit_log (
  id        INTEGER PRIMARY KEY,
  at        TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  user_id   INTEGER,
  username  TEXT,
  well_id   INTEGER,
  module    TEXT,
  action    TEXT NOT NULL,
  entity    TEXT,
  entity_id INTEGER,
  details   TEXT
);
CREATE TABLE config_revisions (
  id          INTEGER PRIMARY KEY,
  well_id     INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  revision_no INTEGER NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'setup-approval',
  snapshot    TEXT NOT NULL,
  note        TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  created_by  TEXT,
  UNIQUE (well_id, revision_no)
);
CREATE TABLE well_config_status (
  well_id        INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  module         TEXT NOT NULL,
  not_applicable INTEGER NOT NULL DEFAULT 0,
  na_reason      TEXT,
  data_changed_at   TEXT,
  last_validated_at TEXT,
  last_result    TEXT,
  updated_by     TEXT,
  PRIMARY KEY (well_id, module)
);

-- ---------- products ----------
CREATE TABLE product_categories (
  id   INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT
);
CREATE TABLE well_products (
  id         INTEGER PRIMARY KEY,
  well_id    INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  unit_price REAL,
  currency   TEXT,
  min_stock  REAL,
  status     TEXT NOT NULL DEFAULT 'Active',${AUDIT},
  UNIQUE (well_id, product_id)
);

-- ---------- OBM formulations ----------
CREATE TABLE obm_formulations (
  id               INTEGER PRIMARY KEY,
  formulation_code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name             TEXT NOT NULL,
  mud_system       TEXT,
  deleted_at       TEXT,${AUDIT}
);
CREATE TABLE obm_formulation_revisions (
  id             INTEGER PRIMARY KEY,
  formulation_id INTEGER NOT NULL REFERENCES obm_formulations(id) ON DELETE CASCADE,
  revision_no    INTEGER NOT NULL,
  status         TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Approved','Superseded')),
  source         TEXT NOT NULL DEFAULT 'manual',
  import_batch_id INTEGER REFERENCES import_batches(id) ON DELETE SET NULL,
  mud_system     TEXT,
  base_oil       TEXT,
  owr            TEXT,
  emulsifier     TEXT,
  wetting_agent  TEXT,
  lime           TEXT,
  organophilic_clay TEXT,
  rheology_modifier TEXT,
  fluid_loss_additive TEXT,
  brine_type     TEXT,
  weighting_material TEXT,
  mud_weight_kgm3 REAL,
  reference_formulation TEXT,
  temp_min_c     REAL,
  temp_max_c     REAL,
  remarks        TEXT,
  approved_by    TEXT,
  approved_at    TEXT,${AUDIT},
  UNIQUE (formulation_id, revision_no)
);
CREATE TABLE obm_formulation_components (
  id            INTEGER PRIMARY KEY,
  revision_id   INTEGER NOT NULL REFERENCES obm_formulation_revisions(id) ON DELETE CASCADE,
  product_id    INTEGER REFERENCES products(id),
  product_name  TEXT NOT NULL,
  function      TEXT,
  concentration_kgm3 REAL,
  orig_value    REAL,
  orig_unit     TEXT,
  sort          INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE well_formulations (
  well_id     INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  revision_id INTEGER NOT NULL REFERENCES obm_formulation_revisions(id),
  PRIMARY KEY (well_id, revision_id)
);

-- ---------- drilling programme (PDDP) ----------
CREATE TABLE drilling_programmes (
  id      INTEGER PRIMARY KEY,
  well_id INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  file_id INTEGER REFERENCES import_files(id) ON DELETE SET NULL,
  extracted_formations TEXT,${REVISION},
  UNIQUE (well_id, revision_no)
);
CREATE TABLE drilling_programme_sections (
  id              INTEGER PRIMARY KEY,
  programme_id    INTEGER NOT NULL REFERENCES drilling_programmes(id) ON DELETE CASCADE,
  phase_no        INTEGER,
  hole_section    TEXT NOT NULL,
  hole_size_mm    REAL,
  start_md_m      REAL,
  td_md_m         REAL,
  casing_size_mm  REAL,
  mud_system      TEXT,
  mud_weight_kgm3 REAL,
  flow_rate_m3min REAL,
  rop_mh          REAL,
  rheology        TEXT,
  operational_params TEXT,
  formations      TEXT,
  remarks         TEXT,
  source          TEXT NOT NULL DEFAULT 'manual',
  sort            INTEGER NOT NULL DEFAULT 0
);

-- ---------- approved mud programme ----------
CREATE TABLE mud_programmes (
  id      INTEGER PRIMARY KEY,
  well_id INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  file_id INTEGER REFERENCES import_files(id) ON DELETE SET NULL,${REVISION},
  UNIQUE (well_id, revision_no)
);
CREATE TABLE mud_programme_intervals (
  id            INTEGER PRIMARY KEY,
  programme_id  INTEGER NOT NULL REFERENCES mud_programmes(id) ON DELETE CASCADE,
  hole_section  TEXT NOT NULL,
  mud_system    TEXT,
  start_md_m    REAL,
  end_md_m      REAL,
  mw_min_kgm3   REAL,
  mw_max_kgm3   REAL,
  pv_min_mpas   REAL, pv_max_mpas REAL,
  yp_min_pa     REAL, yp_max_pa   REAL,
  gel10s_min_pa REAL, gel10s_max_pa REAL,
  gel10m_min_pa REAL, gel10m_max_pa REAL,
  api_fl_max_ml REAL,
  hthp_fl_max_ml REAL,
  es_min_v      REAL,
  owr           TEXT,
  calcium_min_mgl REAL, calcium_max_mgl REAL,
  chloride_min_mgl REAL, chloride_max_mgl REAL,
  total_solids_max_pct REAL,
  recommended_treatments TEXT,
  contingency_treatments TEXT,
  operational_guidelines TEXT,
  source        TEXT NOT NULL DEFAULT 'manual',
  sort          INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE mud_programme_treatments (
  id          INTEGER PRIMARY KEY,
  interval_id INTEGER NOT NULL REFERENCES mud_programme_intervals(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('Recommended','Contingency')),
  description TEXT NOT NULL,
  product_id  INTEGER REFERENCES products(id),
  sort        INTEGER NOT NULL DEFAULT 0
);

-- ---------- directional survey ----------
CREATE TABLE directional_surveys (
  id      INTEGER PRIMARY KEY,
  well_id INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  file_id INTEGER REFERENCES import_files(id) ON DELETE SET NULL,
  survey_type TEXT NOT NULL DEFAULT 'Planned',
  vs_azimuth_deg REAL,${REVISION},
  UNIQUE (well_id, revision_no)
);
CREATE TABLE survey_stations (
  id        INTEGER PRIMARY KEY,
  survey_id INTEGER NOT NULL REFERENCES directional_surveys(id) ON DELETE CASCADE,
  seq       INTEGER NOT NULL,
  md_m      REAL NOT NULL,
  inc_deg   REAL NOT NULL,
  azi_deg   REAL NOT NULL,
  -- as imported / entered (NULL when the source did not give them)
  tvd_m REAL, northing_m REAL, easting_m REAL, vs_m REAL,
  dls_deg30m REAL, build_deg30m REAL, turn_deg30m REAL,
  -- calculated by minimum curvature, always kept separate
  tvd_calc_m REAL, northing_calc_m REAL, easting_calc_m REAL, vs_calc_m REAL,
  dls_calc_deg30m REAL, build_calc_deg30m REAL, turn_calc_deg30m REAL,
  source    TEXT NOT NULL DEFAULT 'imported',
  UNIQUE (survey_id, seq)
);

-- ---------- equipment ----------
CREATE TABLE mud_pits (
  id         INTEGER PRIMARY KEY,
  well_id    INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  pit_code   TEXT NOT NULL,
  name       TEXT NOT NULL,
  pit_type   TEXT,
  shape      TEXT NOT NULL CHECK (shape IN ('Square','Rectangular','Horizontal Cylindrical','Vertical Cylindrical')),
  length_m   REAL, width_m REAL, height_m REAL, diameter_m REAL,
  orientation TEXT,
  calc_capacity_m3    REAL,
  rated_capacity_m3   REAL,
  working_capacity_m3 REAL,
  dead_volume_m3      REAL,
  initial_volume_m3   REAL,
  display_unit TEXT,
  status     TEXT NOT NULL DEFAULT 'Active',
  sort       INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,${AUDIT}
);
CREATE UNIQUE INDEX ux_pits_code ON mud_pits(well_id, pit_code) WHERE deleted_at IS NULL;
CREATE TABLE mud_pumps (
  id           INTEGER PRIMARY KEY,
  well_id      INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  pump_code    TEXT NOT NULL,
  name         TEXT NOT NULL,
  manufacturer TEXT,
  model        TEXT,
  pump_type    TEXT NOT NULL CHECK (pump_type IN ('Triplex','Duplex','Quintuplex')),
  spm          REAL,
  in_service   INTEGER NOT NULL DEFAULT 1,
  status       TEXT NOT NULL DEFAULT 'Available',
  sort         INTEGER NOT NULL DEFAULT 0,
  deleted_at   TEXT,${AUDIT}
);
CREATE UNIQUE INDEX ux_pumps_code ON mud_pumps(well_id, pump_code) WHERE deleted_at IS NULL;
CREATE TABLE pump_specifications (
  pump_id          INTEGER PRIMARY KEY REFERENCES mud_pumps(id) ON DELETE CASCADE,
  cylinders        INTEGER NOT NULL,
  acting           TEXT NOT NULL CHECK (acting IN ('single','double')),
  liner_id_mm      REAL NOT NULL,
  rod_diameter_mm  REAL,
  stroke_length_mm REAL NOT NULL,
  max_spm          REAL,
  vol_efficiency   REAL NOT NULL DEFAULT 0.95,
  mech_efficiency  REAL NOT NULL DEFAULT 0.90,
  max_pressure_kpa REAL,
  max_flow_m3min   REAL,
  mfr_displacement_m3stk  REAL,
  calc_displacement_m3stk REAL
);
CREATE TABLE shale_shakers (
  id           INTEGER PRIMARY KEY,
  well_id      INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  shaker_code  TEXT NOT NULL,
  name         TEXT NOT NULL,
  manufacturer TEXT,
  model        TEXT,
  screen_type  TEXT,
  rated_capacity_m3min REAL,
  status       TEXT NOT NULL DEFAULT 'Active',
  sort         INTEGER NOT NULL DEFAULT 0,
  deleted_at   TEXT,${AUDIT}
);
CREATE UNIQUE INDEX ux_shakers_code ON shale_shakers(well_id, shaker_code) WHERE deleted_at IS NULL;
CREATE TRIGGER trg_shaker_limit BEFORE INSERT ON shale_shakers
WHEN (SELECT COUNT(*) FROM shale_shakers WHERE well_id = NEW.well_id AND deleted_at IS NULL) >= 10
BEGIN SELECT RAISE(ABORT, 'A well can have at most 10 shale shakers.'); END;
CREATE TRIGGER trg_shaker_limit_restore BEFORE UPDATE OF deleted_at ON shale_shakers
WHEN OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL
 AND (SELECT COUNT(*) FROM shale_shakers WHERE well_id = NEW.well_id AND deleted_at IS NULL) >= 10
BEGIN SELECT RAISE(ABORT, 'A well can have at most 10 shale shakers.'); END;
CREATE TABLE shaker_screens (
  id         INTEGER PRIMARY KEY,
  shaker_id  INTEGER NOT NULL REFERENCES shale_shakers(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  mesh       TEXT,
  api_number TEXT,
  opening_um REAL,
  screen_type TEXT,
  UNIQUE (shaker_id, position)
);
CREATE TABLE solids_control_equipment (
  id           INTEGER PRIMARY KEY,
  well_id      INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  equip_code   TEXT NOT NULL,
  name         TEXT NOT NULL,
  category     TEXT NOT NULL CHECK (category IN ('Mud Cleaner','Desander','Desilter','Degasser','Centrifuge','Mud Cooler')),
  equipment_type TEXT,
  manufacturer TEXT,
  model        TEXT,
  units        INTEGER NOT NULL DEFAULT 1,
  rated_capacity_m3min REAL,
  operating_params TEXT,
  status       TEXT NOT NULL DEFAULT 'Active',
  remarks      TEXT,
  sort         INTEGER NOT NULL DEFAULT 0,
  deleted_at   TEXT,${AUDIT}
);
CREATE UNIQUE INDEX ux_sce_code ON solids_control_equipment(well_id, equip_code) WHERE deleted_at IS NULL;

-- ---------- geology ----------
CREATE TABLE lithologies (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  color   TEXT NOT NULL,
  pattern TEXT NOT NULL
);
CREATE TABLE formation_sets (
  id      INTEGER PRIMARY KEY,
  well_id INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  file_id INTEGER REFERENCES import_files(id) ON DELETE SET NULL,${REVISION},
  UNIQUE (well_id, revision_no)
);
CREATE TABLE formations (
  id             INTEGER PRIMARY KEY,
  set_id         INTEGER NOT NULL REFERENCES formation_sets(id) ON DELETE CASCADE,
  formation_code TEXT,
  name           TEXT NOT NULL,
  top_md_m       REAL NOT NULL,
  base_md_m      REAL,
  thickness_m    REAL,
  lithology_id   INTEGER REFERENCES lithologies(id),
  lithology_text TEXT,
  description    TEXT,
  challenges     TEXT,
  expected_mud_system TEXT,
  remarks        TEXT,
  source         TEXT NOT NULL DEFAULT 'manual',
  sort           INTEGER NOT NULL DEFAULT 0
);

-- ---------- units and currency ----------
CREATE TABLE unit_profiles (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind    TEXT NOT NULL CHECK (kind IN ('oilfield','si','custom')),
  builtin INTEGER NOT NULL DEFAULT 0,${AUDIT}
);
CREATE TABLE unit_profile_items (
  profile_id INTEGER NOT NULL REFERENCES unit_profiles(id) ON DELETE CASCADE,
  quantity   TEXT NOT NULL,
  unit       TEXT NOT NULL,
  decimals   INTEGER,
  PRIMARY KEY (profile_id, quantity)
);
CREATE TABLE currencies (
  code     TEXT PRIMARY KEY,
  name     TEXT NOT NULL,
  symbol   TEXT,
  decimals INTEGER NOT NULL DEFAULT 2,
  active   INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE well_currency_config (
  well_id            INTEGER PRIMARY KEY REFERENCES wells(id) ON DELETE CASCADE,
  default_currency   TEXT NOT NULL REFERENCES currencies(code),
  reporting_currency TEXT NOT NULL REFERENCES currencies(code),${AUDIT}
);
CREATE TABLE well_currencies (
  well_id INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  code    TEXT NOT NULL REFERENCES currencies(code),
  PRIMARY KEY (well_id, code)
);
CREATE TABLE exchange_rates (
  id             INTEGER PRIMARY KEY,
  base_code      TEXT NOT NULL REFERENCES currencies(code),
  quote_code     TEXT NOT NULL REFERENCES currencies(code),
  rate           REAL NOT NULL CHECK (rate > 0),
  effective_date TEXT NOT NULL,
  source         TEXT NOT NULL DEFAULT 'manual',
  created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  created_by     TEXT,
  UNIQUE (base_code, quote_code, effective_date)
);

CREATE UNIQUE INDEX ux_wells_code ON wells(well_code);
CREATE INDEX idx_audit_well ON audit_log(well_id, at);
CREATE INDEX idx_batches_well ON import_batches(well_id, module);
CREATE INDEX idx_stations_survey ON survey_stations(survey_id, md_m);
CREATE INDEX idx_formations_set ON formations(set_id, top_md_m);
`;

// Migration v3: pit fluid colours, engineers master, fuller survey / mud programme / OBM price data.
const V3_SQL = `
CREATE TABLE fluid_types (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  code    TEXT,
  color   TEXT NOT NULL,
  sort    INTEGER NOT NULL DEFAULT 0,
  builtin INTEGER NOT NULL DEFAULT 0,
  active  INTEGER NOT NULL DEFAULT 1,${AUDIT}
);
ALTER TABLE mud_pits ADD COLUMN fluid_type_id INTEGER REFERENCES fluid_types(id);
ALTER TABLE mud_pits ADD COLUMN color TEXT;

ALTER TABLE personnel ADD COLUMN employee_id TEXT;
ALTER TABLE personnel ADD COLUMN work_location TEXT;
ALTER TABLE personnel ADD COLUMN nationality TEXT;
ALTER TABLE personnel ADD COLUMN notes TEXT;
ALTER TABLE personnel ADD COLUMN import_batch_id INTEGER REFERENCES import_batches(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX ux_personnel_employee_id ON personnel(employee_id) WHERE employee_id IS NOT NULL;

ALTER TABLE directional_surveys ADD COLUMN metadata TEXT;
ALTER TABLE survey_stations ADD COLUMN tvdss_m REAL;
ALTER TABLE survey_stations ADD COLUMN toolface_deg REAL;
ALTER TABLE survey_stations ADD COLUMN grid_east_m REAL;
ALTER TABLE survey_stations ADD COLUMN grid_north_m REAL;
ALTER TABLE survey_stations ADD COLUMN latitude TEXT;
ALTER TABLE survey_stations ADD COLUMN longitude TEXT;
ALTER TABLE survey_stations ADD COLUMN comment TEXT;

ALTER TABLE mud_programme_intervals ADD COLUMN tvd_m REAL;
ALTER TABLE mud_programme_intervals ADD COLUMN max_inc_deg REAL;
ALTER TABLE mud_programme_intervals ADD COLUMN casing_size TEXT;
ALTER TABLE mud_programme_intervals ADD COLUMN fv_min_sqt REAL;
ALTER TABLE mud_programme_intervals ADD COLUMN fv_max_sqt REAL;
ALTER TABLE mud_programme_intervals ADD COLUMN mbt_min_kgm3 REAL;
ALTER TABLE mud_programme_intervals ADD COLUMN mbt_max_kgm3 REAL;
ALTER TABLE mud_programme_intervals ADD COLUMN ph_min REAL;
ALTER TABLE mud_programme_intervals ADD COLUMN ph_max REAL;
ALTER TABLE mud_programme_intervals ADD COLUMN lgs_max_pct REAL;
ALTER TABLE mud_programme_intervals ADD COLUMN wps_min_mgl REAL;
ALTER TABLE mud_programme_intervals ADD COLUMN wps_max_mgl REAL;
ALTER TABLE mud_programme_intervals ADD COLUMN excess_lime_min_kgm3 REAL;
ALTER TABLE mud_programme_intervals ADD COLUMN excess_lime_max_kgm3 REAL;
ALTER TABLE mud_programme_intervals ADD COLUMN kcl_min_pct REAL;
ALTER TABLE mud_programme_intervals ADD COLUMN kcl_max_pct REAL;
ALTER TABLE mud_programme_intervals ADD COLUMN potential_risks TEXT;
ALTER TABLE mud_programme_intervals ADD COLUMN mitigations TEXT;
ALTER TABLE mud_programme_intervals ADD COLUMN products_json TEXT;
ALTER TABLE mud_programme_intervals ADD COLUMN details_json TEXT;

ALTER TABLE obm_formulation_revisions ADD COLUMN fluid_class TEXT;
ALTER TABLE obm_formulation_revisions ADD COLUMN contract_type TEXT;
ALTER TABLE obm_formulation_revisions ADD COLUMN unit_size TEXT;
ALTER TABLE obm_formulation_revisions ADD COLUMN unit_price REAL;
ALTER TABLE obm_formulation_revisions ADD COLUMN currency TEXT;
`;

// Default pit fluid colours (changeable in Settings): OBM dark brown, SBM light brown, WBM light yellow,
// completion fluid light blue.
const FLUID_TYPES = [
  ['Oil Based Mud', 'OBM', '#5c3a1e'],
  ['Synthetic Based Mud', 'SBM', '#c49a6c'],
  ['Water Based Mud', 'WBM', '#fff3a3'],
  ['Completion Fluid', 'CF', '#add8e6'],
];

const ROLES = [
  ['admin', 'Administrator', 'Everything, including users and roles'],
  ['approver', 'Approver', 'Edit configuration and approve revisions and well setup'],
  ['engineer', 'Engineer', 'Create and edit wells, imports and configuration'],
  ['viewer', 'Viewer', 'Read only'],
];

const CURRENCIES = [
  ['USD', 'US Dollar', '$', 2], ['KWD', 'Kuwaiti Dinar', 'KD', 3], ['INR', 'Indian Rupee', '₹', 2],
  ['SAR', 'Saudi Riyal', 'SR', 2], ['AED', 'UAE Dirham', 'AED', 2], ['EUR', 'Euro', '€', 2],
  ['GBP', 'Pound Sterling', '£', 2], ['QAR', 'Qatari Riyal', 'QR', 2], ['OMR', 'Omani Rial', 'OMR', 3],
  ['BHD', 'Bahraini Dinar', 'BD', 3],
];

// Colour + SVG pattern key for the formation column.
const LITHOLOGIES = [
  ['Sandstone', '#e8c872', 'dots'], ['Shale', '#7d8c6a', 'dash'], ['Claystone', '#9aa77f', 'dash'],
  ['Siltstone', '#b9b27c', 'dotdash'], ['Limestone', '#8fb3d9', 'brick'], ['Dolomite', '#b39ddb', 'brick-slant'],
  ['Chalk', '#e6eef5', 'brick'], ['Marl', '#a7c4a0', 'brick-dash'], ['Anhydrite', '#d98fd1', 'hatch'],
  ['Salt', '#f2f2f2', 'cross'], ['Evaporite', '#e6a8d7', 'hatch'], ['Coal', '#333333', 'solid'],
  ['Conglomerate', '#d9a066', 'circles'], ['Volcanic', '#c46a5a', 'v'], ['Basement', '#a05050', 'cross'],
];

// Migration v4: engineers' monthly rota, and import history lines that can be deleted.
const V4_SQL = `
CREATE TABLE engineer_rota (
  id            INTEGER PRIMARY KEY,
  personnel_id  INTEGER NOT NULL REFERENCES personnel(id) ON DELETE CASCADE,
  year          INTEGER NOT NULL,
  month         INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  sheet_name    TEXT,
  work_location TEXT,
  position      TEXT,
  days_json     TEXT,
  totals_json   TEXT,
  total_days    INTEGER,
  remarks       TEXT,
  legend_json   TEXT,
  import_batch_id INTEGER REFERENCES import_batches(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE (personnel_id, year, month)
);
ALTER TABLE import_batches ADD COLUMN deleted_at TEXT;
ALTER TABLE import_batches ADD COLUMN deleted_by TEXT;
`;

const MODULES = [
  ['well', 'New well information'],
  ['inventory', 'Master inventory'],
  ['obm', 'OBM Master'],
  ['pddp', 'Drilling programme (PDDP)'],
  ['mudprog', 'Approved mud programme'],
  ['survey', 'Planned directional survey'],
  ['pits', 'Mud pits'],
  ['pumps', 'Mud pumps'],
  ['solids', 'Solids control'],
  ['formations', 'Formations'],
  ['units', 'Units'],
  ['currency', 'Currency'],
];

module.exports = { V2_SQL, V3_SQL, V4_SQL, FLUID_TYPES, ROLES, CURRENCIES, LITHOLOGIES, MODULES };
