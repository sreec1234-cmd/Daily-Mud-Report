# Stage 1 technical documentation

## Architecture

```
Electron main process (main.js)
  ├─ MudDatabase (src/db.js)          SQLite through sql.js; whole file in memory, written atomically after each transaction
  │    └─ Stage 1 modules (src/stage1/*) mixed into the class by src/stage1/index.js
  ├─ Services (src/services/*)        units, engineering calculations, Excel import engine — pure functions
  └─ IPC 'db' handler                 checks the method against PERMS and the signed-in user's role, then awaits it
preload.js                            exposes window.api.db(method, ...args) to the window (contextIsolation, sandbox)
renderer/                             vanilla JavaScript, no build step
  ├─ app.js                           existing daily reporting screens, navigation, sign-in, theme
  └─ well/*                           Stage 1 screens
```

The data layer has no Electron dependency. The same class runs under Node for the tests and the browser
harness (`test/ui/harness.js`), so moving to a shared server later means putting an HTTP layer in front of
the same methods and permission map.

### Stage 1 modules

| File | Responsibility |
|---|---|
| `schema.js` | Schema v2 SQL, roles, currencies, lithologies, module list |
| `core.js` | Migration v2, sign-in and sessions, audit log, module change tracking, optimistic locking, generic revisioned datasets |
| `wells.js` | Well Master: create, edit, search, duplicate, archive, restore, history |
| `validation.js` | Module checks, statuses, completion, not-applicable, final approval and snapshot |
| `settings.js` | Unit profiles, well unit system, currencies, exchange rate history, conversion |
| `products.js` | Master inventory and per-well product assignment; inventory import |
| `imports.js` | Import sessions: read, map, preview, commit, history, error reports, templates, undo |
| `obm.js` | OBM formulations with revisions, comparison, well selection; OBM import |
| `programme.js` | PDDP revisions, interval checks, schematic data; PDDP import (also keeps a formation-tops sheet) |
| `mudprog.js` | Mud programme revisions, ranges, treatments, PDDP comparison; mud programme import |
| `survey.js` | Survey revisions, minimum-curvature recalculation into separate columns; survey import |
| `formations.js` | Lithologies, formation revisions, extraction from the PDDP; formation import |
| `pits.js`, `pumps.js`, `solids.js`, `equipment.js` | Rig equipment with shared save / soft delete / reorder / code helpers |
| `integration.js` | `wellMaster(wellId)` (schema `well-master/1`), `wellGeometry`, `pumpSpecifications` for daily reporting |
| `rules.js` | Shared depth-interval and survey checks |

### Screens (renderer/well)

| File | Screens |
|---|---|
| `core.js` | Shared state, unit-aware formatting and form fields, modal, well bar, table helper |
| `import.js` | Four-step import wizard, import history panel |
| `revision.js` | Generic revision page: revision picker, draft grid (edit, reorder, paste from Excel), approve, delete draft |
| `viz.js` | SVG plots, formation column with lithology patterns, drilling programme schematic |
| `views-well.js` | Configuration dashboard, New Well / edit, Well Master, history |
| `views-data.js` | Inventory, OBM, PDDP, mud programme, survey, formations |
| `views-equipment.js` | Pits, pumps, solids control |
| `views-settings.js` | Units, currency, validation and completion, users, audit log, sign-in |

## Security and roles

Passwords are hashed with scrypt and a per-user salt and compared in constant time. The signed-in user is
held in the main process; the window cannot change it. Every window call goes through the IPC handler,
which refuses unknown methods, private methods (leading `_`) and methods above the user's role.

Roles rank viewer (1) < engineer (2) < approver (3) < admin (4). A method needs at least:

| Permission | Methods |
|---|---|
| public | `authStatus`, `createFirstAdmin` (only while no user exists), `login`, `logout` |
| read | every list / get / current / compare / preview / template / history method |
| edit | create and save methods, imports and undo, product and equipment changes, well creation and duplication |
| approve | `approveProgramme`, `approveMudProgramme`, `approveSurvey`, `approveFormations`, `approveObmRevision`, `approveWellSetup`, `setModuleNotApplicable`, `archiveWell`, `restoreWell`, `deleteFormationDraft` |
| admin | `listUsers`, `saveUser`, `deleteWell` |

The full map is `PERMS` in `src/stage1/index.js` (133 methods); [API.md](API.md) lists it by permission.

### Password recovery

Started with `--reset-password` (the `Reset password.cmd` file shipped next to the program), `main.js` sets
`db._recovery`. The window cannot set it, because methods and properties starting with `_` are refused by the bridge.
In this mode `authStatus` reports `recovery: true`, and the sign-in screen offers a reset for one administrator
account (`recoveryAdmins`, `recoverPassword`, both public and both refused when the flag is off). The reset re-activates
the account, writes a `password-reset` row to the audit log as user `recovery`, and turns the flag off. Anyone who can
start the program on the computer can also open the database file, so this does not lower security.

## Data rules

- **Canonical units.** Every engineering value is stored in one SI-based unit per quantity (column names carry
  it: `_m`, `_mm`, `_kgm3`, `_m3min`, `_kpa`, `_m3`, …). Conversion happens only on entry/import and display.
  `src/services/units.js` is shared by the main process and the window.
- **Revisions.** PDDP, mud programme, survey and formations: `Draft → Approved → Superseded`. Only drafts can be
  edited; approving supersedes the previous approved revision. OBM formulations: every change is a new revision.
- **No silent overwrite.** Any change to an approved well's data marks that module changed (`_touchModule`), which
  turns the module status to *Validation Required* until the setup is validated and approved again.
- **Provenance.** Rows record their source (`imported`, `manual`, `edited`, `extracted`, `copied`), the import batch
  and the stored original file. Calculated values live in separate columns.
- **Optimistic locking.** Editable records carry `row_version`; saving an out-of-date copy is refused.
- **Audit.** Every write records user, time, well, module, action and details (before/after for edits).

## Engineering calculations (src/services/calc.js)

All in SI inside: lengths in m (pits) or mm (pumps), volumes in m³.

**Pit capacity**

| Shape | Capacity |
|---|---|
| Square, rectangular | V = L · W · H |
| Vertical cylinder | V = π/4 · D² · H |
| Horizontal cylinder | V = π/4 · D² · L (full); at level h: A = r²·acos((r−h)/r) − (r−h)·√(2rh − h²), V = A · L |

A manufacturer (rated) capacity, when given, is used instead of the geometric one and is labelled as such.
Totals: system = Σ capacity of pits in service; usable = Σ max(0, initial − dead); available = Σ working − Σ initial.

**Pump displacement per stroke**

| Type | Displacement |
|---|---|
| Triplex (n = 3), quintuplex (n = 5), single-acting | V = n · π/4 · D² · S |
| Duplex, double-acting | V = 2 · π/4 · S · (2D² − d²) |

D = liner ID, S = stroke length, d = piston rod diameter. Check: a 6.5 in × 12 in triplex gives 0.1231 bbl/stk.
Theoretical flow = V · SPM; effective flow = theoretical · volumetric efficiency; overall efficiency =
volumetric · mechanical; utilisation = effective / maximum flow. A manufacturer displacement overrides the geometric one.

**Survey, minimum curvature**

For stations 1 and 2 (inclination I, azimuth A, ΔMD):

```
cos β = cos(I2 − I1) − sin I1 · sin I2 · (1 − cos(A2 − A1))
RF    = (2/β) · tan(β/2)           (RF = 1 when β = 0)
ΔN    = ΔMD/2 · (sin I1 cos A1 + sin I2 cos A2) · RF
ΔE    = ΔMD/2 · (sin I1 sin A1 + sin I2 sin A2) · RF
ΔTVD  = ΔMD/2 · (cos I1 + cos I2) · RF
DLS   = β · 30 / ΔMD   (deg/30 m)
VS    = N cos(VSaz) + E sin(VSaz)
```

The first station is the tie-in (its TVD/N/E when given, else a straight hole from surface). VS azimuth is the
revision's value or the closure direction of the last station. Build and turn are ΔI and ΔA (wrapped to ±180°)
per 30 m.

## Import engine (src/services/importer.js, src/stage1/imports.js)

1. `importStart(module, wellId, {name, bytes})` reads the workbook (ExcelJS for .xlsx, own parser for .csv; .xls is
   refused with a message) or a PDF (see Programme documents below), keeps the file bytes in the session, detects the header row (best score of matched
   synonyms in the first 20 rows), maps columns by synonyms and guesses units from header text.
2. `importSheetSetup` / `importPreview` rebuild records with the chosen sheet, header row, mapping, units and cell
   edits. Each record is typed (number, integer, date, enum, range), converted to canonical units with the original
   value kept, and checked for mandatory fields, ranges, duplicates (by the module's key fields) and module rules.
3. `importCommit(token, {mode})` runs the module's commit in one transaction: `valid` imports good rows and records
   the rejected ones; `all` imports only if every row is valid. A failed commit is rolled back and recorded as a
   failed batch. The original file is copied to `<database folder>/imports/<Well ID>/` with its SHA-256.
4. `undoImport(batchId)` reverses a batch (removes the rows it added, restores the values it changed) unless its
   data has been approved since.

### Programme documents (src/services/document.js, src/services/extract.js)

`readDocument(name, bytes)` returns `{kind: 'pdf'|'excel'|'csv', sheets, doc}`. A PDF is read with pdfjs-dist
(legacy build, `isEvalSupported: false`): text items are grouped into lines by baseline, text drawn twice for bold is
removed, and each page becomes a block of lines with cells `{text, x0, x1}`. A worksheet becomes the same kind of block,
with merged cells kept as spans. A PDF with fewer than 20 characters of text is refused as scanned.

`findTables(doc, spec)` finds tables in the blocks: a header of up to 7 lines (2 for a worksheet) is matched against the
spec's column patterns, a larger-font title above it is dropped, spanning header titles are added to every column they
cover, data cells go to the column they overlap (nearest centre in a PDF, the titled column to the left in a sheet),
wrapped lines are attached to the nearest row, and a repeated header on the next page continues the table.

Each module with a document reader has `extract(doc)` in its import spec (`pddp`, `mudprog`, `formations`). The
extractor turns the tables it finds into a sheet whose headers are the module's own field labels with the document's
units (for example "Planned Section TD (ft)"), so mapping, unit conversion, validation, correction, commit and undo are
the same code as for Excel. `importStart` puts extracted sheets first, keeps the original sheets for manual mapping,
returns `kind` and `extraction: {notes, sheets}`, and refuses a PDF for a module without a reader or a PDF in which no
table was found. `importSpecsList` reports `pdf: true` for the modules that read PDFs.

PDDP rules: sections come from the hole-size table when it has depths (at least 2 rows; logging, sampling and coring
tables are skipped), otherwise from the casing setting depths (tie-backs skipped). A missing hole size is the smallest
listed hole size larger than the casing OD + 0.5 in, with a note in the remarks. The section mud weight is the highest
formation mud weight in the section; the mud system comes from the formation mud types or the mud type table. The
formation tops found in the PDDP are kept with the import, so **Extract from PDDP** uses the document's own table.

Templates (`importTemplate`) list every field, mark mandatory ones, give the accepted units and include example
rows; every template imports with no rejected rows (checked by the UI test).

## Validation engine (src/stage1/validation.js)

`wellSetupStatus(wellId)` runs the checks of each module without recording anything and returns each module's
status, completion (share of mandatory checks passing), errors, warnings and checks. `runWellValidation` records the
result per module. `approveWellSetup` re-validates inside the transaction, refuses while any mandatory check fails,
saves `wellMaster(wellId)` as a numbered configuration revision, sets the well to Approved and returns the
completion message.

Mandatory checks include: all well fields filled; master products exist and products are assigned; selected OBM
formulations are approved; PDDP, mud programme, survey and formations have an approved revision; sections have
hole size and TD with no overlapping intervals; mud weight ranges given and min ≤ max; survey has ≥ 2 stations in
MD order with valid inclination and azimuth; pits have a known capacity, working ≤ capacity, dead ≤ working; pumps
have a known displacement and a volumetric efficiency in (0, 1]; at least one and no more than 10 shakers; a unit
profile; exchange rates for every currency used. Gaps between intervals, missing prices and differences between
the planned TD and the deepest section are warnings. OBM and survey may be marked not applicable by an approver,
with a reason.

## Integration with daily reporting

`wellMaster(wellId)` returns one JSON document (`schema: "well-master/1"`) with the well, units, currency and
rates, products, formulations, the approved programmes, survey, formations and all equipment, in canonical units.
`wellGeometry` and `pumpSpecifications` give the daily report what it needs for hole volumes and pump output.
The approval snapshot stored in `config_revisions` is this same document.


## Schema version 3: pit colours, engineers, master lists in their own layout

Upgrade from version 2 (`migrateV3`, in one transaction after the file is backed up):

- `fluid_types` (name, code, colour, active) seeded with OBM `#5c3a1e`, SBM `#c49a6c`, WBM `#fff3a3`,
  Completion Fluid `#add8e6`; `mud_pits.fluid_type_id` and `mud_pits.color` (own colour). `listPits` returns
  `display_color` = the pit's own colour, else its fluid's colour.
- `personnel` gains `employee_id` (unique when given), `work_location`, `nationality`, `notes`, `import_batch_id`.
  Module `src/stage1/engineers.js`: `listEngineers`, `saveEngineer`, `setEngineerActive`, import spec `engineers`
  (matched by employee ID, then name; undo deletes added people not used on a well and restores updated ones).
- `directional_surveys.metadata` (report header values and tables, JSON, copied to a new revision with the rows);
  `survey_stations` gains `tvdss_m`, `toolface_deg`, `grid_east_m`, `grid_north_m`, `latitude`, `longitude`, `comment`.
- `mud_programme_intervals` gains `tvd_m`, `max_inc_deg`, `casing_size`, `fv_min/max_sqt`, `mbt_min/max_kgm3`,
  `ph_min/max`, `lgs_max_pct`, `wps_min/max_mgl`, `excess_lime_min/max_kgm3`, `kcl_min/max_pct`, `potential_risks`,
  `mitigations`, `products_json`, `details_json`.
- `obm_formulation_revisions` gains `fluid_class`, `contract_type`, `unit_size`, `unit_price`, `currency`.
- New unit quantity `funnel_viscosity` in s/qt only (Marsh funnel time is for one quart; times for another volume
  are not proportional, so no conversion is offered).

Readers for lists kept in their own layout are in `src/services/masters.js` (`engineersForImport`,
`productsForImport`, `obmForImport`, `surveyForImport`). Each returns sheets headed with the module's own field
labels and units, so mapping, unit conversion, validation, correction, commit and undo are the import engine's
usual steps; payloads (generated product codes, survey report details) ride on the sheet object to `commit`.
A sheet already laid out as the template is left to the normal mapping. `spec.pdf === false` marks a module with
a reader as Excel only. `readWorkbook` reports hidden sheets.

`src/services/mudprog-pages.js` reads a mud programme laid out one interval per page. Sections are found by their
headings; columns by header positions (overlap, else nearest centre, right edge for numbers, left edge for text),
so it does not depend on page coordinates. Values written over several lines are joined ("220K-" + "240K",
"6-15/" + "8-25"). The properties header is found from its units row when the section heading is missing from
the page text. Two pages with the same heading are one interval; each section is taken from the first page that
has it, and the treatment plan from all pages. Treatment instructions are stored one per line
(`mud_programme_treatments`); text typed on one line may still separate them with semicolons.

## Schema version 4: engineers' monthly rota, deleting import history lines

`migrateV4`: table `engineer_rota` (personnel, year, month, sheet, work location, position, `days_json` one code per
day, `totals_json` by code, `total_days`, `remarks`, `legend_json`, `import_batch_id`; one row per engineer and
month), and `import_batches.deleted_at` / `deleted_by`. `listImportHistory` leaves deleted lines out;
`deleteImportHistory` marks the line and writes an audit entry, it does not touch imported records.

`engineersForImport` merges the employee sheet with every roster sheet (by employee ID, then name, then a name
within two letters), and rides the rota on the sheet (`sheet.rota`, keyed by row index) to `commit`, which writes
each month with `_writeRota` (replacing that month; the replaced row goes into the undo data). Undo deletes the
batch's months and restores replaced ones. The OBM screen is titled OBM Master.
