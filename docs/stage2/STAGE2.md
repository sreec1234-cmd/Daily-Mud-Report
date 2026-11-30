# Stage 2: well geometry, drill string and BHA

Stage 2 adds the casing and drill string masters, BHA configurations (imported, built or copied), the report
sections 2.1 to 2.9 and the drill string schematic. Database schema version **5**.

## Using it

**Daily report tabs.** Once a daily report is started (New daily report) or opened, a tab bar above it opens, in the same window: Daily report, Well geometry & drill string, BHA Master & well BHAs, Drill String Master, Casing Master. The tabs go away when you leave daily reporting. Well geometry & drill string needs the new report to be saved first. The daily report screen no longer has the mud properties table or the volumes section (older reports keep theirs), and costs are shown in the well's reporting currency from Currency settings.

- **Casing Master**: one row per casing size, weight and grade (OD, weight, ID, wall, drift, grade, connection).
  "Add API 5CT standard sizes" adds 27 common sizes from 4-1/2" to 20": ID = OD − 2 × wall, drift = ID − 1/8" up to
  9-5/8", − 5/32" up to 13-3/8", − 3/16" above. Sizes can also be imported from Excel, or typed in.
- **Drill String Master**: drill pipe, HWDP, collars, stabilisers, motors, MWD/LWD, jars, subs and so on, with OD,
  ID, weight, tool joint OD/ID, length, connection. Import from Excel or type in.
- **BHA Master and well BHAs**: the BHAs of the selected well, the BHA Master (saved BHAs any well can copy), other
  wells' BHAs with "Copy to this well", and the import history (undo, delete line).
  - **Import BHA (Excel / PDF / picture)**: the tally can be bottom-up (bit first) or top-down (drill pipe first); the
    order is detected and stored bit first. BHA tallies in their own layout are read directly (see "BHA formats" below). Blank dimensions are filled from the Drill String Master when the description
    matches. "Drill pipe runs to surface" makes the top drill pipe length = bit depth − everything below it.
  - **BHA editor**: grid with type, description (pick from the Drill String Master to fill the sizes), serial no.,
    OD, ID, TJ OD/ID, weight, length, quantity, move up/down, add on top or at the bottom. Rows with errors are red,
    warnings amber. Approve locks the BHA (approval needs the approve permission and no errors); "Copy to edit"
    makes a new draft. Save to BHA Master / Copy to well.

**Import checks** (preview before commit; the original file is kept with the import batch)

| Check | Severity |
|---|---|
| No component name, no OD, no length | error |
| No bit, more than one bit, bit not at the bottom | error |
| Sequence number repeated, gaps, out of order | error / warning |
| Same serial number on two rows | error |
| Identical consecutive rows | warning |
| ID not smaller than OD; tool joint OD smaller than body OD | error |
| OD larger than the hole size | error |
| All ODs under 40 mm (inches read as millimetres), any OD over 1300 mm, all lengths under 1.5 m (feet read as metres) | error |
| Drill pipe below collars; motor or RSS more than three components above the bit | warning |
| No ID or no weight | warning |
| Unrecognised tool (type Other and not in the Drill String Master) | warning |
| Not in the Drill String Master; ID different from the master | info |

Units are read from the header (in, mm, ft, m, lb/ft, kg/m) and can be changed in the mapping step.

**BHA formats read directly** (each BHA found is offered first as a ready-mapped sheet; the original sheets stay available)

| Layout | What is read |
|---|---|
| Rig BHA worksheet, one BHA per sheet (# / Stand / TOOL / LENGTH / TOTAL / SERIAL / PIN / BOX / O.D. / I.D. / FISH NECK / PPF) | every sheet is a BHA; filler lines, TOTAL and signature lines ignored; nozzles written in the bit's BOX cell (3X22, JETS-9x16) go to the bit's notes |
| Joint-by-joint tally (Rack No. / Std No. / Items / Length / Total Length / Serial / Pin / Box / OD / ID / Lbs/ft) | names merged across columns, headers on two lines ("OD" over "(in)"), sizes written 6-3/4", 8 1/4", 81/4"; the tally ends at a merged note line (F/C: ...) |
| Directional BHA sheet (No. / Rack No. / Tool / Length / Total / Serial / Stand No. / Pin / Box / O.D. / I.D.) | OD written gauge/body (15.75/9.5): body is the OD, gauge goes to notes; a bit with no OD takes the size in its name; a "BACK UP" section below is left out |
| Design software export (hidden sheet with Order / Name / Count / Connections / OuterDiameter / InnerDiameter / Length / TotalLength / TotalAccumLength / NominalWeight / MaxOD, units on the second row) | the clean component table is used; Max OD is the tool joint OD for drill pipe and HWDP, a note for other tools |
| Work string PDF report (# / Item description / Qty / Bottom and Top connection / Body OD / Min ID / Max OD / Item length / Total length / Accumulated / Nominal weight) | each numbered row; multi-word connections; item length per joint |
| Picture of a table (.jpg, .png): screenshot or photo with the table's grid lines | the grid is found from its lines and every cell is read by OCR (offline, English); then read like the layouts above. A line with only a gauge (a stabiliser on the motor) becomes a note on the tool above |

Joints listed one by one (5"DP 260, 5"DP 259 ...) are grouped into one line per run of the same pipe, with the
number of joints, the average length per joint (the total is unchanged) and all serial numbers. "27 JTS X ... HWDP
837.00" gives 27 joints of 31.00 ft: the length is checked against the running total column to tell a per-joint length
from the total of the joints. Lines are numbered from the bit. Rows without a name but with sizes are kept so the
checks flag them. A BHA read from a workbook of several BHAs is named after its sheet.

**Daily report → "Well geometry & drill string ›"** (also in the menu under Daily reporting)

| Tab | Content | Calculated |
|---|---|---|
| 2.1 Well information | DMR number (default `DMR-<well code>-NNN`), time, engineers 1 and 2, operator and contractor reps, activity, MD, TVD, inclination, azimuth, mud programme interval, formation, NPT | drilled since last report = MD − previous MD |
| 2.2 Cased hole | "Add new casing" searches the Casing Master; top and shoe MD, liner | length = shoe − top; last shoe |
| 2.3 Open hole | hole size (buttons from the drilling programme), section start (button: last shoe), end (button: report MD), washout % | length; volume = π/4 · D² · L × (1 + washout/100) |
| 2.4 Bit | bit no., size, type, make, serial, IADC, nozzles | TFA = Σ n · π/4 · (size/32 in)² |
| 2.5 Drill string | BHA used (new, copy, open), bit depth | total string, BHA length, weight in air |
| 2.6 BHA import | import a tally straight into this report | |
| 2.7 BHA visualization | schematic (below) | |
| 2.8 Drilling parameters | WOB, RPM, ROP min/max, drilling hours, rotating, slack-off and pick-up weights | average ROP = drilled / drilling hours |
| 2.9 Time distribution | from/to (24:00 allowed, midnight wrap), activity, NPT | hours; total must be 24 h; NPT and drilling hours |

A new report starts from the previous one (people, interval, formation, casing, open hole, bit, BHA, parameters).
"Validate & save" refuses to save with errors; "Save" keeps the draft and shows the checks.

**Schematic** (BHA editor and tab 2.7): vertical drawing of the string in its real order, bit at the bottom; name,
OD, ID, length, top and bottom depth and tool joint sizes beside each component; total string length; depth ruler.
Click a component for its details. Views: full drill string, BHA only, component-wise detail, depth-wise (true
vertical scale, casing shoes and open hole drawn), dimension-wise (diameters to scale with dimension arrows),
2D technical drawing (hatched section, centre line, title block). Export PNG or PDF (A4/A3).

## Technical notes

- Canonical units: mm for diameters, m for depths and lengths, kg/m, kN, m/hr, mm². New quantities in
  `src/services/units.js`: `force` (kN, klb, lbf, tonf), `linear_weight` (kg/m, lb/ft), `rotary_speed`, `area`,
  `time_hours`.
- `src/services/bha.js` (shared with the window): `classify`, `stringDepths`, `tfaMm2`, `matchMaster`, `validate`.
- `src/stage2/schema.js` (v5 tables, API casing table), `casing.js`, `drillstring.js`, `report2.js`;
  window: `renderer/well/schematic.js`, `renderer/well/views-stage2.js`.
- The legacy `reports` columns (md, tvd, activity, engineer) are kept in step when Stage 2 is saved.
- PDFs: text PDFs only; a scanned PDF is refused with a message (save the page as a picture to use OCR).
- `src/services/bhaextract.js` reads BHA layouts into the import's sheet format; `src/services/ocr.js` finds ruled
  table grids in a picture and reads each cell with tesseract.js (English model `4.0.0_best_int`, shipped with the
  program, no internet needed). Workbooks that report a million formatted rows are read up to the last row with data.

## Database (version 5)

`casing_master`, `drillstring_master`, `bha` (well_id NULL = BHA Master; status Draft/Approved; source, source file,
copied_from, import batch), `bha_components` (seq 1 = bit), `report_s2` (one row per report), `report_casing`,
`report_openhole`, `report_bit` (nozzles JSON, TFA), `report_time`. The upgrade from version 4 runs in one
transaction; the SI unit profile gets the new quantities.

## API

| Permission | Methods |
|---|---|
| read | `listCasingMaster`, `listDrillStringMaster`, `listBhas`, `getBha`, `getReportS2`, `validateReportS2` |
| edit | `saveCasingMaster`, `setCasingStatus`, `addApiCasingSizes`, `saveDrillStringMaster`, `setDrillStringStatus`, `saveBha`, `copyBha`, `deleteBha`, `saveReportS2` |
| approve | `approveBha` |

Import modules: `casing`, `drillstring` (Excel), `bha` (Excel or text PDF, well scoped).

## Tests

- `npm test`: 51 tests pass: Stage 2 in `test/stage2.test.js`, BHA layouts (rig worksheet, joint-by-joint, directional,
  design export, work string PDF, picture grid) in `test/bhaformats.test.js`; synthetic look-alike data only.
- `node test/ui/stage2.js [screenshotDir]`: browser run of Casing Master with API sizes, Drill String Master entry
  in oilfield units, BHA tally import, BHA editor and approval, a BHA picture read by OCR, report tabs 2.1 to 2.9, adding casing, all six
  schematic views, PNG and PDF export (file signatures checked), save. Passes with no browser errors.
- `npm run test:ui` (Stage 1 workflow) still passes.
