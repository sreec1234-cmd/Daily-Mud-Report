# Stage 1 database

SQLite (through sql.js), one file: `Documents\MudReport\mudreport.db` by default. Schema version is kept in
`PRAGMA user_version`; Stage 1 is version **2**.

## Migration from version 1

When the program opens a version 1 database it:

1. copies the file to `mudreport.db.v1-backup-<date-time>` next to it;
2. runs the whole migration in one transaction (rolled back completely on any error);
3. creates the new tables and adds columns to `rigs`, `wells` and `products` (additive only: nothing is dropped
   or renamed, so the daily reporting screens keep working);
4. seeds roles, currencies, lithologies, product categories and the Oilfield and SI unit profiles;
5. gives each existing well a Well ID (`WL-<year>-<nnnn>`), marks it `Legacy`, records the units its reports were
   written in (`legacy_units`), and creates a client record from its operator.

The migration is tested against a real version 1 file (`test/fixtures/v1.db`).

## Entity relationships

```mermaid
erDiagram
  wells ||--o{ reports : "daily reports (existing)"
  wells }o--|| rigs : rig
  wells }o--o| clients : client
  wells }o--o| contractors : contractor
  wells }o--o| personnel : engineer
  wells }o--o| unit_profiles : "unit system"
  unit_profiles ||--o{ unit_profile_items : units
  users ||--o{ user_roles : has
  roles ||--o{ user_roles : grants
  users ||--o{ audit_log : writes

  products }o--o| product_categories : category
  wells ||--o{ well_products : uses
  products ||--o{ well_products : "assigned to"

  obm_formulations ||--o{ obm_formulation_revisions : revisions
  obm_formulation_revisions ||--o{ obm_formulation_components : products
  wells ||--o{ well_formulations : selects
  obm_formulation_revisions ||--o{ well_formulations : "selected in"

  wells ||--o{ drilling_programmes : "PDDP revisions"
  drilling_programmes ||--o{ drilling_programme_sections : sections
  wells ||--o{ mud_programmes : "mud programme revisions"
  mud_programmes ||--o{ mud_programme_intervals : intervals
  mud_programme_intervals ||--o{ mud_programme_treatments : treatments
  wells ||--o{ directional_surveys : "survey revisions"
  directional_surveys ||--o{ survey_stations : stations
  wells ||--o{ formation_sets : "formation revisions"
  formation_sets ||--o{ formations : formations
  formations }o--o| lithologies : lithology

  wells ||--o{ mud_pits : pits
  wells ||--o{ mud_pumps : pumps
  mud_pumps ||--|| pump_specifications : specification
  wells ||--o{ shale_shakers : "max 10"
  shale_shakers ||--o{ shaker_screens : screens
  wells ||--o{ solids_control_equipment : equipment

  wells ||--|| well_currency_config : currency
  wells ||--o{ well_currencies : "other currencies"
  currencies ||--o{ exchange_rates : rates

  wells ||--o{ well_config_status : "module status"
  wells ||--o{ config_revisions : "approved snapshots"
  import_files ||--o{ import_batches : imports
  import_batches ||--o{ import_rows_rejected : rejected
```

## Conventions

- Engineering values are stored in canonical SI units; the column name carries the unit (`_m`, `_mm`, `_kgm3`,
  `_m3`, `_m3min`, `_kpa`, `_mpas`, `_pa`, `_ml`, `_mgl`, `_um`, `_deg30m`, `_c`).
- Revisioned headers have `revision_no`, `status` (`Draft`, `Approved`, `Superseded`), `source`, `import_batch_id`,
  `file_id`, `approved_by`, `approved_at`, `superseded_at`.
- Editable records have `created_at/by`, `updated_at/by` and `row_version` (optimistic locking).
  Equipment is soft-deleted (`deleted_at`) so history keeps its references.
- `shale_shakers` has two triggers that refuse an 11th active shaker for a well, in addition to the check in code.
- Exchange rates are unique per (base, quote, effective date); a new date adds history.

## Table reference

Generated from a freshly migrated database.

### audit_log

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| at | TEXT | required, default datetime('now','localtime') |
| user_id | INTEGER |  |
| username | TEXT |  |
| well_id | INTEGER |  |
| module | TEXT |  |
| action | TEXT | required |
| entity | TEXT |  |
| entity_id | INTEGER |  |
| details | TEXT |  |

### clients

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| name | TEXT | required |
| country | TEXT |  |
| notes | TEXT |  |
| deleted_at | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### config_revisions

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| well_id | INTEGER | required, → wells.id |
| revision_no | INTEGER | required |
| kind | TEXT | required, default 'setup-approval' |
| snapshot | TEXT | required |
| note | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |

### contractors

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| name | TEXT | required |
| notes | TEXT |  |
| deleted_at | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### currencies

| Column | Type | Notes |
|---|---|---|
| code | TEXT | primary key |
| name | TEXT | required |
| symbol | TEXT |  |
| decimals | INTEGER | required, default 2 |
| active | INTEGER | required, default 1 |

### directional_surveys

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| well_id | INTEGER | required, → wells.id |
| file_id | INTEGER | → import_files.id |
| survey_type | TEXT | required, default 'Planned' |
| vs_azimuth_deg | REAL |  |
| revision_no | INTEGER | required |
| status | TEXT | required, default 'Draft' |
| title | TEXT |  |
| source | TEXT | required, default 'manual' |
| import_batch_id | INTEGER | → import_batches.id |
| notes | TEXT |  |
| approved_by | TEXT |  |
| approved_at | TEXT |  |
| superseded_at | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### drilling_programme_sections

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| programme_id | INTEGER | required, → drilling_programmes.id |
| phase_no | INTEGER |  |
| hole_section | TEXT | required |
| hole_size_mm | REAL |  |
| start_md_m | REAL |  |
| td_md_m | REAL |  |
| casing_size_mm | REAL |  |
| mud_system | TEXT |  |
| mud_weight_kgm3 | REAL |  |
| flow_rate_m3min | REAL |  |
| rop_mh | REAL |  |
| rheology | TEXT |  |
| operational_params | TEXT |  |
| formations | TEXT |  |
| remarks | TEXT |  |
| source | TEXT | required, default 'manual' |
| sort | INTEGER | required, default 0 |

### drilling_programmes

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| well_id | INTEGER | required, → wells.id |
| file_id | INTEGER | → import_files.id |
| extracted_formations | TEXT |  |
| revision_no | INTEGER | required |
| status | TEXT | required, default 'Draft' |
| title | TEXT |  |
| source | TEXT | required, default 'manual' |
| import_batch_id | INTEGER | → import_batches.id |
| notes | TEXT |  |
| approved_by | TEXT |  |
| approved_at | TEXT |  |
| superseded_at | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### exchange_rates

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| base_code | TEXT | required, → currencies.code |
| quote_code | TEXT | required, → currencies.code |
| rate | REAL | required |
| effective_date | TEXT | required |
| source | TEXT | required, default 'manual' |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |

### formation_sets

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| well_id | INTEGER | required, → wells.id |
| file_id | INTEGER | → import_files.id |
| revision_no | INTEGER | required |
| status | TEXT | required, default 'Draft' |
| title | TEXT |  |
| source | TEXT | required, default 'manual' |
| import_batch_id | INTEGER | → import_batches.id |
| notes | TEXT |  |
| approved_by | TEXT |  |
| approved_at | TEXT |  |
| superseded_at | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### formations

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| set_id | INTEGER | required, → formation_sets.id |
| formation_code | TEXT |  |
| name | TEXT | required |
| top_md_m | REAL | required |
| base_md_m | REAL |  |
| thickness_m | REAL |  |
| lithology_id | INTEGER | → lithologies.id |
| lithology_text | TEXT |  |
| description | TEXT |  |
| challenges | TEXT |  |
| expected_mud_system | TEXT |  |
| remarks | TEXT |  |
| source | TEXT | required, default 'manual' |
| sort | INTEGER | required, default 0 |

### import_batches

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| well_id | INTEGER | → wells.id |
| module | TEXT | required |
| file_id | INTEGER | → import_files.id |
| sheet_name | TEXT |  |
| header_row | INTEGER |  |
| mapping | TEXT |  |
| status | TEXT | required |
| total_records | INTEGER | required, default 0 |
| imported_records | INTEGER | required, default 0 |
| updated_records | INTEGER | required, default 0 |
| rejected_records | INTEGER | required, default 0 |
| duplicate_records | INTEGER | required, default 0 |
| missing_mandatory | INTEGER | required, default 0 |
| validation_errors | INTEGER | required, default 0 |
| target_table | TEXT |  |
| target_id | INTEGER |  |
| undo_data | TEXT |  |
| undone_at | TEXT |  |
| message | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |

### import_files

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| well_id | INTEGER | → wells.id |
| module | TEXT | required |
| original_name | TEXT | required |
| stored_path | TEXT |  |
| sha256 | TEXT | required |
| size_bytes | INTEGER | required |
| uploaded_at | TEXT | required, default datetime('now','localtime') |
| uploaded_by | TEXT |  |

### import_rows_rejected

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| batch_id | INTEGER | required, → import_batches.id |
| row_no | INTEGER | required |
| reasons | TEXT | required |
| data | TEXT |  |

### lithologies

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| name | TEXT | required |
| color | TEXT | required |
| pattern | TEXT | required |

### mud_checks

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| report_id | INTEGER | required, → reports.id |
| seq | INTEGER | required |
| time | TEXT |  |
| source | TEXT |  |
| depth | REAL |  |
| flowline_temp | REAL |  |
| mw | REAL |  |
| fv | REAL |  |
| r600 | REAL |  |
| r300 | REAL |  |
| r200 | REAL |  |
| r100 | REAL |  |
| r6 | REAL |  |
| r3 | REAL |  |
| pv | REAL |  |
| yp | REAL |  |
| gel10s | REAL |  |
| gel10m | REAL |  |
| gel30m | REAL |  |
| api_fl | REAL |  |
| hthp_fl | REAL |  |
| hthp_temp | REAL |  |
| cake | REAL |  |
| ph | REAL |  |
| pm | REAL |  |
| pf | REAL |  |
| mf | REAL |  |
| cl | REAL |  |
| ca | REAL |  |
| hardness | REAL |  |
| mbt | REAL |  |
| sand | REAL |  |
| solids | REAL |  |
| oil | REAL |  |
| water | REAL |  |
| es | REAL |  |
| owr | TEXT |  |
| lgs | REAL |  |
| hgs | REAL |  |

### mud_pits

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| well_id | INTEGER | required, → wells.id |
| pit_code | TEXT | required |
| name | TEXT | required |
| pit_type | TEXT |  |
| shape | TEXT | required |
| length_m | REAL |  |
| width_m | REAL |  |
| height_m | REAL |  |
| diameter_m | REAL |  |
| orientation | TEXT |  |
| calc_capacity_m3 | REAL |  |
| rated_capacity_m3 | REAL |  |
| working_capacity_m3 | REAL |  |
| dead_volume_m3 | REAL |  |
| initial_volume_m3 | REAL |  |
| display_unit | TEXT |  |
| status | TEXT | required, default 'Active' |
| sort | INTEGER | required, default 0 |
| deleted_at | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### mud_programme_intervals

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| programme_id | INTEGER | required, → mud_programmes.id |
| hole_section | TEXT | required |
| mud_system | TEXT |  |
| start_md_m | REAL |  |
| end_md_m | REAL |  |
| mw_min_kgm3 | REAL |  |
| mw_max_kgm3 | REAL |  |
| pv_min_mpas | REAL |  |
| pv_max_mpas | REAL |  |
| yp_min_pa | REAL |  |
| yp_max_pa | REAL |  |
| gel10s_min_pa | REAL |  |
| gel10s_max_pa | REAL |  |
| gel10m_min_pa | REAL |  |
| gel10m_max_pa | REAL |  |
| api_fl_max_ml | REAL |  |
| hthp_fl_max_ml | REAL |  |
| es_min_v | REAL |  |
| owr | TEXT |  |
| calcium_min_mgl | REAL |  |
| calcium_max_mgl | REAL |  |
| chloride_min_mgl | REAL |  |
| chloride_max_mgl | REAL |  |
| total_solids_max_pct | REAL |  |
| recommended_treatments | TEXT |  |
| contingency_treatments | TEXT |  |
| operational_guidelines | TEXT |  |
| source | TEXT | required, default 'manual' |
| sort | INTEGER | required, default 0 |

### mud_programme_treatments

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| interval_id | INTEGER | required, → mud_programme_intervals.id |
| kind | TEXT | required |
| description | TEXT | required |
| product_id | INTEGER | → products.id |
| sort | INTEGER | required, default 0 |

### mud_programmes

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| well_id | INTEGER | required, → wells.id |
| file_id | INTEGER | → import_files.id |
| revision_no | INTEGER | required |
| status | TEXT | required, default 'Draft' |
| title | TEXT |  |
| source | TEXT | required, default 'manual' |
| import_batch_id | INTEGER | → import_batches.id |
| notes | TEXT |  |
| approved_by | TEXT |  |
| approved_at | TEXT |  |
| superseded_at | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### mud_pumps

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| well_id | INTEGER | required, → wells.id |
| pump_code | TEXT | required |
| name | TEXT | required |
| manufacturer | TEXT |  |
| model | TEXT |  |
| pump_type | TEXT | required |
| spm | REAL |  |
| in_service | INTEGER | required, default 1 |
| status | TEXT | required, default 'Available' |
| sort | INTEGER | required, default 0 |
| deleted_at | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### obm_formulation_components

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| revision_id | INTEGER | required, → obm_formulation_revisions.id |
| product_id | INTEGER | → products.id |
| product_name | TEXT | required |
| function | TEXT |  |
| concentration_kgm3 | REAL |  |
| orig_value | REAL |  |
| orig_unit | TEXT |  |
| sort | INTEGER | required, default 0 |

### obm_formulation_revisions

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| formulation_id | INTEGER | required, → obm_formulations.id |
| revision_no | INTEGER | required |
| status | TEXT | required, default 'Draft' |
| source | TEXT | required, default 'manual' |
| import_batch_id | INTEGER | → import_batches.id |
| mud_system | TEXT |  |
| base_oil | TEXT |  |
| owr | TEXT |  |
| emulsifier | TEXT |  |
| wetting_agent | TEXT |  |
| lime | TEXT |  |
| organophilic_clay | TEXT |  |
| rheology_modifier | TEXT |  |
| fluid_loss_additive | TEXT |  |
| brine_type | TEXT |  |
| weighting_material | TEXT |  |
| mud_weight_kgm3 | REAL |  |
| reference_formulation | TEXT |  |
| temp_min_c | REAL |  |
| temp_max_c | REAL |  |
| remarks | TEXT |  |
| approved_by | TEXT |  |
| approved_at | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### obm_formulations

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| formulation_code | TEXT | required |
| name | TEXT | required |
| mud_system | TEXT |  |
| deleted_at | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### personnel

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| full_name | TEXT | required |
| position | TEXT |  |
| company | TEXT |  |
| email | TEXT |  |
| phone | TEXT |  |
| user_id | INTEGER | → users.id |
| active | INTEGER | required, default 1 |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### product_categories

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| name | TEXT | required |
| description | TEXT |  |

### product_usage

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| report_id | INTEGER | required, → reports.id |
| product_id | INTEGER | required, → products.id |
| received | REAL | required, default 0 |
| used | REAL | required, default 0 |
| returned | REAL | required, default 0 |
| unit_price | REAL |  |

### products

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| code | TEXT | required |
| name | TEXT | required |
| category | TEXT |  |
| unit | TEXT |  |
| unit_size | TEXT |  |
| unit_price | REAL | required, default 0 |
| sg | REAL |  |
| supplier | TEXT |  |
| active | INTEGER | required, default 1 |
| description | TEXT |  |
| category_id | INTEGER | → product_categories.id |
| product_group | TEXT |  |
| density_kgm3 | REAL |  |
| packaging | TEXT |  |
| consumption_unit | TEXT |  |
| currency | TEXT |  |
| status | TEXT | required, default 'Active' |
| created_at | TEXT |  |
| updated_at | TEXT |  |
| updated_by | TEXT |  |
| import_batch_id | INTEGER |  |
| row_version | INTEGER | required, default 1 |

### pump_specifications

| Column | Type | Notes |
|---|---|---|
| pump_id | INTEGER | primary key, → mud_pumps.id |
| cylinders | INTEGER | required |
| acting | TEXT | required |
| liner_id_mm | REAL | required |
| rod_diameter_mm | REAL |  |
| stroke_length_mm | REAL | required |
| max_spm | REAL |  |
| vol_efficiency | REAL | required, default 0.95 |
| mech_efficiency | REAL | required, default 0.90 |
| max_pressure_kpa | REAL |  |
| max_flow_m3min | REAL |  |
| mfr_displacement_m3stk | REAL |  |
| calc_displacement_m3stk | REAL |  |

### reports

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| well_id | INTEGER | required, → wells.id |
| report_no | INTEGER | required |
| report_date | TEXT | required |
| section_id | INTEGER | → sections.id |
| md | REAL |  |
| tvd | REAL |  |
| activity | TEXT |  |
| mud_type | TEXT |  |
| engineer | TEXT |  |
| remarks | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| updated_at | TEXT | required, default datetime('now','localtime') |

### rigs

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| name | TEXT | required |
| contractor | TEXT |  |
| notes | TEXT |  |
| contractor_id | INTEGER | → contractors.id |
| rig_type | TEXT |  |
| environment | TEXT |  |
| active | INTEGER | required, default 1 |

### roles

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| code | TEXT | required |
| name | TEXT | required |
| description | TEXT |  |

### sections

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| well_id | INTEGER | required, → wells.id |
| hole_size | TEXT | required |
| casing_size | TEXT |  |
| mud_system | TEXT |  |
| start_depth | REAL |  |
| end_depth | REAL |  |
| start_date | TEXT |  |
| end_date | TEXT |  |
| sort | INTEGER | required, default 0 |

### settings

| Column | Type | Notes |
|---|---|---|
| key | TEXT | primary key |
| value | TEXT |  |

### shaker_screens

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| shaker_id | INTEGER | required, → shale_shakers.id |
| position | INTEGER | required |
| mesh | TEXT |  |
| api_number | TEXT |  |
| opening_um | REAL |  |
| screen_type | TEXT |  |

### shale_shakers

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| well_id | INTEGER | required, → wells.id |
| shaker_code | TEXT | required |
| name | TEXT | required |
| manufacturer | TEXT |  |
| model | TEXT |  |
| screen_type | TEXT |  |
| rated_capacity_m3min | REAL |  |
| status | TEXT | required, default 'Active' |
| sort | INTEGER | required, default 0 |
| deleted_at | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### solids_control_equipment

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| well_id | INTEGER | required, → wells.id |
| equip_code | TEXT | required |
| name | TEXT | required |
| category | TEXT | required |
| equipment_type | TEXT |  |
| manufacturer | TEXT |  |
| model | TEXT |  |
| units | INTEGER | required, default 1 |
| rated_capacity_m3min | REAL |  |
| operating_params | TEXT |  |
| status | TEXT | required, default 'Active' |
| remarks | TEXT |  |
| sort | INTEGER | required, default 0 |
| deleted_at | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### survey_stations

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| survey_id | INTEGER | required, → directional_surveys.id |
| seq | INTEGER | required |
| md_m | REAL | required |
| inc_deg | REAL | required |
| azi_deg | REAL | required |
| tvd_m | REAL |  |
| northing_m | REAL |  |
| easting_m | REAL |  |
| vs_m | REAL |  |
| dls_deg30m | REAL |  |
| build_deg30m | REAL |  |
| turn_deg30m | REAL |  |
| tvd_calc_m | REAL |  |
| northing_calc_m | REAL |  |
| easting_calc_m | REAL |  |
| vs_calc_m | REAL |  |
| dls_calc_deg30m | REAL |  |
| build_calc_deg30m | REAL |  |
| turn_calc_deg30m | REAL |  |
| source | TEXT | required, default 'imported' |

### unit_profile_items

| Column | Type | Notes |
|---|---|---|
| profile_id | INTEGER | primary key, required, → unit_profiles.id |
| quantity | TEXT | primary key, required |
| unit | TEXT | required |
| decimals | INTEGER |  |

### unit_profiles

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| name | TEXT | required |
| kind | TEXT | required |
| builtin | INTEGER | required, default 0 |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### user_roles

| Column | Type | Notes |
|---|---|---|
| user_id | INTEGER | primary key, required, → users.id |
| role_id | INTEGER | primary key, required, → roles.id |

### users

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| username | TEXT | required |
| full_name | TEXT | required |
| password_hash | TEXT | required |
| password_salt | TEXT | required |
| active | INTEGER | required, default 1 |
| last_login_at | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### volumes

| Column | Type | Notes |
|---|---|---|
| report_id | INTEGER | primary key, → reports.id |
| active | REAL |  |
| reserve | REAL |  |
| hole | REAL |  |
| built | REAL |  |
| received | REAL |  |
| dumped | REAL |  |
| loss_downhole | REAL |  |
| loss_surface | REAL |  |
| loss_sce | REAL |  |
| remarks | TEXT |  |

### well_config_status

| Column | Type | Notes |
|---|---|---|
| well_id | INTEGER | primary key, required, → wells.id |
| module | TEXT | primary key, required |
| not_applicable | INTEGER | required, default 0 |
| na_reason | TEXT |  |
| data_changed_at | TEXT |  |
| last_validated_at | TEXT |  |
| last_result | TEXT |  |
| updated_by | TEXT |  |

### well_currencies

| Column | Type | Notes |
|---|---|---|
| well_id | INTEGER | primary key, required, → wells.id |
| code | TEXT | primary key, required, → currencies.code |

### well_currency_config

| Column | Type | Notes |
|---|---|---|
| well_id | INTEGER | primary key, → wells.id |
| default_currency | TEXT | required, → currencies.code |
| reporting_currency | TEXT | required, → currencies.code |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### well_formulations

| Column | Type | Notes |
|---|---|---|
| well_id | INTEGER | primary key, required, → wells.id |
| revision_id | INTEGER | primary key, required, → obm_formulation_revisions.id |

### well_products

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| well_id | INTEGER | required, → wells.id |
| product_id | INTEGER | required, → products.id |
| unit_price | REAL |  |
| currency | TEXT |  |
| min_stock | REAL |  |
| status | TEXT | required, default 'Active' |
| created_at | TEXT | required, default datetime('now','localtime') |
| created_by | TEXT |  |
| updated_at | TEXT | required, default datetime('now','localtime') |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |

### wells

| Column | Type | Notes |
|---|---|---|
| id | INTEGER | primary key |
| name | TEXT | required |
| field | TEXT |  |
| operator | TEXT |  |
| rig_id | INTEGER | → rigs.id |
| well_type | TEXT |  |
| spud_date | TEXT |  |
| engineers | TEXT |  |
| notes | TEXT |  |
| created_at | TEXT | required, default datetime('now','localtime') |
| well_code | TEXT |  |
| well_number | TEXT |  |
| client_id | INTEGER | → clients.id |
| contractor_id | INTEGER | → contractors.id |
| location | TEXT |  |
| country | TEXT |  |
| contract_ref | TEXT |  |
| environment | TEXT |  |
| planned_spud_date | TEXT |  |
| planned_td_m | REAL |  |
| status | TEXT | required, default 'Planned' |
| engineer_id | INTEGER | → personnel.id |
| unit_profile_id | INTEGER | → unit_profiles.id |
| setup_status | TEXT | required, default 'Draft' |
| setup_approved_at | TEXT |  |
| setup_approved_by | TEXT |  |
| legacy_units | TEXT |  |
| duplicated_from | INTEGER | → wells.id |
| archived_at | TEXT |  |
| created_by | TEXT |  |
| updated_at | TEXT |  |
| updated_by | TEXT |  |
| row_version | INTEGER | required, default 1 |


## Version 3 additions

| Table | Columns added |
|---|---|
| fluid_types (new) | id, name (unique, any case), code, color (`#rrggbb`), sort, builtin, active, created/updated by and at, row_version |
| mud_pits | fluid_type_id → fluid_types.id, color (the pit's own colour, else its fluid's colour is shown) |
| personnel | employee_id (unique when given), work_location, nationality, notes, import_batch_id → import_batches.id |
| directional_surveys | metadata (JSON: report header values, report tables, section azimuth) |
| survey_stations | tvdss_m, toolface_deg, grid_east_m, grid_north_m, latitude, longitude, comment |
| mud_programme_intervals | tvd_m, max_inc_deg, casing_size, fv_min_sqt, fv_max_sqt, mbt_min_kgm3, mbt_max_kgm3, ph_min, ph_max, lgs_max_pct, wps_min_mgl, wps_max_mgl, excess_lime_min_kgm3, excess_lime_max_kgm3, kcl_min_pct, kcl_max_pct, potential_risks, mitigations, products_json, details_json |
| obm_formulation_revisions | fluid_class, contract_type, unit_size, unit_price, currency |
