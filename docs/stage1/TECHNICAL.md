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
   refused with a message), keeps the file bytes in the session, detects the header row (best score of matched
   synonyms in the first 20 rows), maps columns by synonyms and guesses units from header text.
2. `importSheetSetup` / `importPreview` rebuild records with the chosen sheet, header row, mapping, units and cell
   edits. Each record is typed (number, integer, date, enum, range), converted to canonical units with the original
   value kept, and checked for mandatory fields, ranges, duplicates (by the module's key fields) and module rules.
3. `importCommit(token, {mode})` runs the module's commit in one transaction: `valid` imports good rows and records
   the rejected ones; `all` imports only if every row is valid. A failed commit is rolled back and recorded as a
   failed batch. The original file is copied to `<database folder>/imports/<Well ID>/` with its SHA-256.
4. `undoImport(batchId)` reverses a batch (removes the rows it added, restores the values it changed) unless its
   data has been approved since.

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
