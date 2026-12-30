# Stage 2: well geometry, drill string and BHA

Stage 2 adds the casing and drill string masters, BHA configurations (imported, built or copied), the report
sections 2.1 to 2.9 and the drill string schematic. Database schema version **5**.

## Using it

**Daily report tabs.** Once a daily report is started (New daily report) or opened, a tab bar above it opens, in the same window: Daily report, BHA Master & well BHAs, Drill String Master, Casing Master. The tabs go away when you leave daily reporting. The BHA and master screens have a "← Back to report" button. The daily report holds the header and sections 1.0 to 14.0 (below), which open once the new report has been saved. The daily report screen no longer has the product usage, remarks or volumes sections (older reports keep their data), and costs are shown in the well's reporting currency from Currency settings. "Save report" saves the header and every section; "Validate & save" saves only when no section has errors.

- **Casing Master**: one row per casing size, weight and grade (OD, weight, ID, wall, drift, grade, connection).
  "Add API 5CT standard sizes" adds 27 common sizes from 4-1/2" to 20": ID = OD − 2 × wall, drift = ID − 1/8" up to
  9-5/8", − 5/32" up to 13-3/8", − 3/16" above. Sizes can also be imported from Excel, or typed in.
  The tubular database (below) adds 832 casing rows by size, weight and grade with collapse, burst (internal yield,
  plain end), body yield, joint strength by connection (STC / LTC / BTC) and capacity.
- **Drill String Master**: drill pipe, HWDP, collars, stabilisers, motors, MWD/LWD, jars, subs and so on, with OD,
  ID, weight, tool joint OD/ID, length, capacity, displacement, connection, source. Import from Excel or type in.
  Tabs: All, Tubulars (drill pipe, HWDP, drill collars), Downhole tools. A row without a category is a tubular when it
  is drill pipe, HWDP or a drill collar, a downhole tool otherwise. Capacity (π/4·ID²) and displacement
  (π/4·(OD²−ID²)) per length are worked out from the OD and ID when they are left blank (unit: bbl/ft or m³/m).

**Tubular database and downhole tools** (`src/stage2/tubulars.js`, `src/stage2/tubulars-data.js`):
- Tubular database, from "Tubular Database.xlsx": casing (834 rows of the sheet, 832 after two repeated rows), drill
  pipe (31, `5" Drill pipe 19.5 lb/ft`), HWDP (7, `5" HWDP 49.3 lb/ft`) and drill collars (30, `8" Drill collar 2.8" ID`)
  with OD, ID, weight, capacity and displacement as the sheet gives them (1 lb/ft = 1.488164 kg/m, 1 bbl/ft =
  0.521612 m³/m). Pipe length 9.45 m (31 ft), collars 9.14 m (30 ft).
- Standard downhole tools (68): mud motor, MWD, LWD, RSS, drilling jar, jar accelerator, near-bit and string
  stabilizer, roller reamer, under-reamer, shock sub, float sub, bit sub, circulating sub, crossover, NMDC and pony
  collar in 4-3/4" (ID 2-1/4", NC38), 6-3/4" (2-13/16", NC50), 8" (2-13/16", 6-5/8" REG) and 9-1/2" (3", 7-5/8" REG);
  weight of a steel tube of that OD and ID, typical lengths. These are typical values marked so in the notes: the
  vendor's data sheet replaces them.
- Whipstocks, milling assemblies / mills and UBHO subs (database version 38, Build 81), each its own component type
  and its own group in "Add from the database":
  - Whipstock (57): for 4-1/2", 5", 5-1/2", 7", 7-5/8", 9-5/8" (40-47 and 53.5 lb/ft), 10-3/4" and 13-3/8" casing, the
    one-trip whipstock with window milling assembly (hydraulic set; OD is the mill), hydraulic-set (permanent anchor),
    mechanical-set (bottom-trip anchor), retrievable (hydraulic anchor) and whipstock with packer, and the retrieving
    hook; open-hole whipstocks for 6-1/8", 8-1/2" and 12-1/4" hole. Whipstock OD and window mill OD under the drift of
    the heaviest casing weight; ID is the running / setting tool bore (the body is solid and has no bore on the schematic).
  - Mill (80): per casing size the window milling assembly (window + follow + watermelon mills), lead (window /
    starting) mill, follow mill, watermelon (string) mill, taper mill, junk mill, pilot mill and expandable section mill;
    junk and watermelon mills for 6-1/8", 8-1/2", 12-1/4" and 17-1/2" open hole.
  - UBHO sub (60): orienting (UBHO) sub, non-magnetic UBHO sub and UBHO sub with float bore in the 20 sub body sizes.
    The orienting (UBHO) subs loaded earlier as "Sub" become "UBHO sub" when the database is upgraded.
  - A BHA with a mill or a whipstock at the bottom (a milling or sidetrack run) needs no bit: no "No bit found" warning.
    The schematic draws the whipstock as a ramp and the mill with cutters.
- Both are loaded when the database is upgraded to version 22. "Load tubular database" (Drill String Master and
  Casing Master) and "Load standard downhole tools" load them again: a row that is there keeps its values and only
  its empty fields are filled.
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

**Report header: hole section.** The hole sections of the well are taken from the current drilling programme (the
first time a report is opened, and again when the programme gains a section), with casing size and mud system. A
report without a section gets the one holding its MD (a sidetrack added later wins over its parent section); the
hint under the box says so and the report is marked unsaved. "+ Add" next to the box adds a section, for example a
sidetrack ("12-1/4\" ST1"), with its kick-off MD, planned end, casing and mud system, and puts it on the report.

**Actual survey (Directional survey page).** "Import actual survey" reads the MWD / gyro survey file (Excel or CSV;
wellpath reports in their own layout as for the planned survey). Stations are added to the well's actual survey; a
station at the same MD (within 1 cm) is replaced; the import can be undone from the history. It does not reopen an
approved well setup. Positions are worked out by minimum curvature and each station is compared with the planned
survey at the same MD (the planned point placed on the minimum-curvature arc between planned stations): Δ inc, Δ azi,
Δ TVD (positive = deeper), right / left of the planned direction, horizontal offset and distance from plan =
√(horizontal² + Δ TVD²). Stations farther than the tolerance (default 10 m, set per well) are flagged; plots show the
plan view, vertical section and distance from plan against MD. Stations below the planned TD are listed but not
compared. Table `actual_survey_stations` and `actual_survey_settings` (database version 7).

**Daily report → sections 1.0 to 14.0**

The sections are listed on the left of the report in six groups (Well and hole, Drill string and BHA, Operations,
Fluids and circulation, Solids control, Inventory), each with its number; a red count shows errors to correct, an amber dot warnings. Below
1100 px wide the list becomes one scrolling row above the section. Internally the sections keep their earlier keys
(2.1 to 2.14), so saved reports and checks are unchanged; the window and the messages show 1.0 to 14.0. The Inventory
group also holds Active inventory (∑), a view of 13.0 and 14.0 together.

| Tab | Content | Calculated |
|---|---|---|
| 1.0 Well information | DMR number (default `DMR-<well code>-NNN`), time, engineers 1 and 2, operator and contractor reps, activity, MD, TVD, inclination, azimuth, mud programme interval, formation, NPT | drilled since last report = MD − previous MD |
| 2.0 Cased hole | "Add new casing" searches the Casing Master; top and shoe MD, liner | length = shoe − top; last shoe |
| 3.0 Open hole | hole size (buttons from the drilling programme), section start (button: last shoe), end (button: report MD), washout % | length; volume = π/4 · D² · L × (1 + washout/100) |
| 4.0 Bit | bit no., size, type, make, serial, IADC, nozzles | TFA = Σ n · π/4 · (size/32 in)² |
| 5.0 BHA | BHA of the report (new, copy, open, import a tally from Excel, PDF or picture, with the import history), bit depth; a draft BHA is edited here: "Add from the database" (choose drill pipe, HWDP, drill collar, stabilizers, crossovers, jars, subs, whipstocks, milling assemblies / mills, UBHO subs or other downhole tools, then only that group's Drill String Master entries are listed; tools can be narrowed to one type; joints / quantity; on top, under the drill pipe, or at the bottom) and typed lines; saved with the report | total string, BHA length, weight in air |
| 6.0 BHA visualization | schematic (below) | |
| 9.0 Drilling parameters | WOB, RPM, ROP min/max, drilling hours, rotating, slack-off and pick-up weights | average ROP = drilled / drilling hours |
| 8.0 Time distribution | hours (typed directly, no start and end time), activity, NPT; + Add row offers the hours left of the 24 | total must be 24 h; NPT and drilling hours |
| 10.0 Mud properties | fluid type (OBM, SBM, WBM), salt of the brine (CaCl2, NaCl, sodium formate; not asked for WBM, which is NaCl), weighted or non-weighted mud, oil / synthetic SG, LGS and HGS SG (HGS only for weighted mud), rheological model; up to 6 checks; additional properties (name, unit, a value per check) | see below |
| 11.0 Mud pumps | SPM of each pump only; everything else comes from the well configuration | displacement, flow rate per pump and in total |
| 14.0 Fluid inventory | receipts, internal transfers, losses, transfers out, adjustments (per pit and the hole), measured volumes | closing volume per pit, circulating and reserve volume, by fluid type, treatment volume from 13.0 |
| Active inventory | (view only) | fluids per pit and hole, by system and fluid type; product stock, status and value |
| 13.0 Product inventory | receipts, consumption (fresh mix or treatment, by pit), transfers out, adjustments | closing stock, cost, volume and weight added |
| 12.0 Solids control equipment | screens of each shaker and mud cleaner, hours run, oil on cuttings, underflow and overflow densities | shaker load, UF − OF |

**14.0 Fluid inventory.** The same principle as 13.0, for the mud, laid out like the Vol Summary sheet of the DMR
workbook. Locations: each pit of the well (Mud pit configuration) and the hole. Per location: closing = opening +
volume mixed (base fluid + water + products + weighting material) + whole mud received ± transfers − sent out − losses
± adjustments. The opening is the pit's initial volume plus every movement of the earlier reports, so editing an
earlier report carries forward.

- Receipts: source (whole mud from mud plant, whole mud from other rig / well, base fluid, water), fluid from the
  well's fluid master (the OBM Master formulations assigned to the well), the pit it goes into, volume and unit price
  (the master price, can be changed on the line). Cost = volume ÷ price unit × unit price (price unit from the
  master's unit size, for example "1 /bbl"); the cost is part of the daily and cumulative cost of the report, the
  report list and the dashboard. Example: 100 bbl at 13.89 per bbl = 1,389.00.
- Products: what 13.0 puts into each pit (fresh mix and treatment) adds its volume (weight ÷ density, or the liquid
  volume); weighting materials (category with "weight") are shown apart. It can be turned off for a report.
- Hole volume, calculated from 1.0 (MD), 2.0 Cased hole, 3.0 Open hole (with washout; the bit size of 4.0 when no
  open hole size is given) and 5.0 Drill string (`src/services/holevolume.js`): hole capacity = Σ π/4 × D² × L with
  D the smallest casing ID covering each interval, else the open hole size; pipe displacement = Σ π/4 × (OD² − ID²) ×
  L; hole volume = capacity − displacement = annular volume + drill string capacity + below the bit (D²/1029.4
  bbl/ft, as in the DMR sheet). The change in hole volume and the losses from the hole are taken from the pit chosen to
  fill the hole (the first active pit by default). On the first report with fluids the hole is taken as full. Without
  the geometry the hole is kept from its own movements.
- Losses as in the workbook: shakers / hydroclones, cuttings retention, centrifuge, evaporation, pit cleaning,
  tripping, surface, interface, dead volume, left in hole, formation (downhole), dumped. Downhole losses come out of the
  hole.
- Fluid stock per fluid of the master (whole mud on location not yet in the active system): opening + received −
  used (into an active pit or the hole) − backload − lost (from a reserve pit) = closing stock, with its value.
- Measured (strapped) volume per pit: the difference from the calculated volume, and "Book" adds a correction.
- Errors: a closing volume below zero, a line without its pit or volume, a receipt, transfer or adjustment into a
  calculated hole. Warnings: a pit over its capacity, a measured difference, whole mud without its fluid, a fluid stock
  below zero.
- The day's figures are kept in the `volumes` table in the settings volume unit: active, reserve, hole, built (volume
  mixed), received (whole mud), dumped and losses downhole, surface and solids control.

**Active inventory.** What is on location at the end of the report day: fluid on location, circulating volume,
reserve and storage, each pit and the hole with fill against capacity and measured volume, volume by system and fluid
type; products on location with closing stock, minimum, status (OK, below minimum, out of stock), used today, price
and value. It follows what is typed in 13.0 and 14.0 before the report is saved. Open it from the navigator or from
"View active inventory" in 13.0 and 14.0.

**13.0 Product inventory.** Opening stock → receipts (purchase, transfer in), consumption (fresh mix or treatment,
into a pit of the well: active, suction, reserve and the other pit types), transfers out (rig, warehouse, other) and
adjustments (damaged: stock down; returned to stock: stock up; correction: + or −) → closing stock = opening + receipts − consumption − transfers out
± adjustments. The opening stock is everything before the report, so editing an earlier report carries forward; a
closing stock below zero is an error, below the well's minimum stock a warning. Products: those assigned to the well
(all active products when none is assigned), plus any with stock. Cost = quantity consumed × unit price (well price,
else master price), kept with each saved line; the Daily cost and Cumulative cost cards at the top of the report follow
the consumption as it is typed. Volume added to the mud: a product packed by volume ("55 gal drum") adds its volume, a
product packed by weight ("100 lb sack", "25 kg") adds weight ÷ density (density, else SG × 1000); totals for fresh mix
and treatment and per pit, with the weight added. The pack size is the new Pack size / Pack size unit of the Master
inventory, else read from the packaging text; when it or the SG is missing the line is listed as not counted (never as
0). Example: 100 sacks of 100 lb barite at SG 4.2 → 1.080 m³ (6.79 bbl); 2 drums of 55 gal → 2.62 bbl. The day's totals
are kept in `product_usage` (received = receipts + positive adjustments, used = consumption, returned = transfers out +
negative adjustments), so the report list, dashboard and stock work as before; product lines of reports entered on the
old screen are shown as transactions.

**12.0 Solids control equipment.** Shows the shale shakers and the other equipment (mud cleaners, desanders,
desilters, degassers, centrifuges, mud coolers) entered in Well management → Solids control equipment, as soon as they
are added there. Name, code, make, model, status, units and capacity are read-only. Entered on the report: the mesh on
each deck of the shakers and mud cleaners (starting from the previous report's screens, or the configuration),
hours run, oil on cuttings (shakers, mud cleaners, centrifuges) and underflow / overflow density (mud cleaners,
desanders, desilters, centrifuges). Calculated: shaker load = circulating rate from 11.0 ÷ rated capacity of the shakers
with hours run (warning above 100 %), and UF − OF. Checks: hours 0 to 24, oil on cuttings 0 to 100 %, densities above 0,
underflow lighter than overflow (warning), equipment not Active but run (warning), more screens than decks. Like the
pumps, each report keeps a copy of the equipment; "Use the current configuration" takes in later changes.

**Mud cleaner screens (Well management → Solids control equipment).** A mud cleaner now has a number of screens,
a screen type and a screen per deck (mesh, API number, opening, type), entered and checked as for a shale shaker;
duplicating it copies its screens. Other categories have no screens.

**11.0 Mud pumps.** The pumps are those of Well management → Mud pump configuration, with their type, liner ID,
rod diameter (duplex), stroke length, volumetric efficiency, maximum SPM and pressure rating; they are shown but
not edited here. The user enters the SPM of each pump (blank or 0 = not running). Displacement per stroke at 100 %:
single-acting triplex or quintuplex n · π/4 · D² · S, double-acting duplex 2 · π/4 · S · (2D² − d²); a manufacturer
displacement in the configuration is used instead when given. Displacement at efficiency = displacement × volumetric
efficiency; flow rate = SPM × displacement × volumetric efficiency; the total is the sum of the running pumps, and the
pressure rating shown is the lowest of the running pumps. Example: triplex 6-1/2" × 12" at 96 %: 0.1231 bbl/stk,
0.1182 bbl/stk at efficiency, 496.5 gpm at 100 SPM. Checks: SPM above the pump's maximum or negative (error), SPM on a
pump that is not "Available" (warning), no displacement in the configuration (error). Each saved report keeps a copy
of the pump data it was calculated with; when the configuration changes later, the section says so and "Use the
current configuration" takes the new data (the SPM entered are kept). A new report starts with no SPM; "Use the SPM of
report #N" copies the previous report's.

**2.10 Mud properties.** The rows follow the fluid type. All: sample time, source, depth, flowline temperature, mud
weight and its temperature, funnel viscosity, rheology temperature, 600/300/200/100/6/3 rpm readings, gels, HTHP
filtrate, temperature and cake, retort oil (or synthetic) and water. OBM / SBM: whole-mud alkalinity (POM),
electrical stability, whole-mud chlorides. WBM: API filtrate and cake, sand, pH, Pm, Pf, Mf, filtrate chlorides,
calcium, total hardness, MBT, KCl. A water based mud takes NaCl as the salt of its water phase (no salt choice).
Weighted or non-weighted mud: for a non-weighted mud all corrected solids are low gravity solids (HGS = 0, LGS kg/m³ =
10 × LGS SG × LGS %vol), with a warning when the average solids SG is more than 0.3 above the LGS SG. Additional
properties: any other test of the day, with its name, unit and a value per check (`report_mud.extra_json`); the names
and units are carried to the next report, without the values. Calculated (grey rows, API RP 13B-1/13B-2/13D):

| Value | Equation |
|---|---|
| PV, YP, LSRYP | θ600 − θ300; θ300 − PV; 2θ3 − θ6 |
| Total solids | 100 − oil − water |
| O/W (S/W) ratio | 100 · oil / (oil + water), rounded, and the rest |
| Excess lime (OBM/SBM) | 1.295 × POM lb/bbl |
| Salt from chlorides | CaCl2 = 1.565 × Cl⁻, NaCl = 1.648 × Cl⁻ (sodium formate: %wt and brine SG are entered as measured) |
| Salt %wt of the water phase | OBM/SBM: 100 · C / (C + 10⁴ · water %); WBM (filtrate): W = C / (10⁴ · ρ(W)) solved by iteration |
| Brine SG | CaCl2: 0.99707 + 0.007923 W + 0.00004964 W²; NaCl: 0.99707 + 0.006504 W + 0.00004395 W² |
| Water phase salinity | 10⁴ · W ppm; 10⁴ · W · ρbrine mg/L |
| Brine %vol | 100 · water / (ρbrine · (100 − W)) |
| Corrected solids | 100 − oil − brine |
| Average solids SG | (100 · MW(SG) − oil · ρoil − brine · ρbrine) / corrected solids |
| HGS / LGS %vol | HGS = (ρs − ρLGS)/(ρHGS − ρLGS) · corrected solids; LGS = corrected solids − HGS |
| LGS / HGS concentration | 10 · SG · %vol kg/m³ (≈ 3.5 · SG · %vol lb/bbl) |
| Power law (API RP 13D) | pipe n = 3.32 log(θ600/θ300), K = 5.11 θ600/1022ⁿ; annulus n = 0.657 log(θ100/θ3), K = 5.11 θ100/170.2ⁿ |
| Herschel-Bulkley | τy = 2θ3 − θ6, n = 3.32 log((θ600 − τy)/(θ300 − τy)), K = (θ300 − τy)/511ⁿ |

A value stays blank until every input it needs is entered, so a part-filled check never shows negative LGS / HGS. An
average solids SG outside the LGS to HGS range is reported as a warning and not split. The model table shows each
model's parameters and its RMS fit to the dial readings, the best fit, and a chart of the readings against the three
curves; the model chosen for the report is highlighted. A new report starts with the previous report's fluid, salt,
densities and model. Checks entered on the old mud properties screen are read into 2.10 (from the units of the
general settings).

**Specification from the mud programme.** 2.10 compares every check with the well's mud programme (the approved
revision; a draft is used and labelled when none is approved). The interval is the one chosen in 2.1, else the one
holding the report MD; it can be changed above the table. A Specification column shows the limits in the display
units: mud weight, funnel viscosity, PV, YP, gels 10 s and 10 min, API and HTHP filtrate (max), electrical
stability (min), calcium, chlorides, total solids (max), MBT, pH, LGS (max), water phase salinity, excess lime, KCl
and the O/W ratio when it is given as a range (75/25-85/15; a single ratio is shown as the target). Values inside the
limits are outlined green, outside red; each check shows "In spec" or how many properties are out, and the Checks
list names them (warnings: the report can still be saved).

A new report starts from the previous one (people, interval, formation, casing, open hole, bit, BHA, parameters).
"Validate & save" refuses to save with errors; "Save" keeps the draft and shows the checks.

**Schematic** (BHA editor and tab 2.7): vertical drawing of the string in its real order, bit at the bottom; name,
OD, ID, length, top and bottom depth and tool joint sizes beside each component; total string length; depth ruler.
Click a component for its details. Views: full drill string, BHA only, component-wise detail, depth-wise (true
vertical scale, casing shoes and open hole drawn), dimension-wise (diameters to scale with dimension arrows),
2D technical drawing (hatched section, centre line, title block). Export PNG or PDF (A4/A3).

## Product consumption into the Active or Reserve system (13.0)

A consumption in 13.0 goes into a system, not a pit: "Added to" is the Active system or the Reserve system. Under the
line, the volume the product adds (quantity × volume per unit: the pack volume, or pack weight ÷ density) is shared over
the tanks or pits of that system that are in service (the tank status of 14.0 at the end of the report): type the
volume (or the quantity, when the product has no volume per unit) of each tank, or "Split evenly" / "Split by tank
volume" (in proportion to the opening volume of each tank; the last tank takes the rest, so the parts add up exactly).
The line shows the quantity and the share of each tank and "Distributed X of Y". A system with one tank in service
takes the whole quantity; "+ Add consumption" starts with the system and tanks of the last line; changing the system
drops the tanks of the other system.

Validation (Validate & save) refuses a consumption with no system, tanks that do not add up to the quantity used (both
ways), a tank of another well, the same tank twice and a negative part; a plain save keeps what is shared and the rest
as a line with no tank (with a warning). Storage: one `report_inventory_tx` line per tank with the same group (`grp`)
and system (`system`); stock, cost, RECAP, product usage and transaction history work line by line and the screen reads
them back as one consumption. Concentrations follow: each tank gets its share of the product mass in 14.0 (volume
added per pit) and 15.0 (the Active system is one mixed volume; each Reserve tank keeps its own concentration). Undoing
one tank line makes the consumption smaller by that part; restoring it puts it back. The DMR treatment text names the
system and the tanks ("Added 20 sack Lime to the reserve system (Reserve 1, Reserve 2)").

## Fluid receipt: distribution over tanks and tank status

A receipt in 14.0 goes into the Active system or the Reserve system ("Receive into … and distribute into its tanks"):
enter the volume received, choose the system, then distribute it into one or more tanks of that system (tank, volume),
or use "Split evenly" / "Split by tank volume". The system is read back from the first tank of the receipt. One tank takes the whole volume as it is typed; "+ Tank" adds a tank with the volume still to
distribute; the line shows "Distributed X of Y". Validation refuses a receipt whose tanks do not add up to the volume
received, a tank of another well and a tank out of service. Each tank becomes its own line in `report_fluid_tx` with
the group (`grp`) and the volume received (`grp_total_m3`), so the pit volumes, fluid stock, cost, RECAP and
transaction history work line by line; the screen reads them back as one receipt. Undoing one tank line makes the
receipt smaller by its volume; restoring it puts it back.

Tank status: every tank is Active (circulated with the active system) or Reserve. The status starts from the pit type
of Well configuration → Mud pit configuration (Active and Suction pits are Active; Reserve, Settling, Sand trap, Pill,
Slug, Trip tank, Mixing, Storage and Premix are Reserve) and can be changed on a receipt line, for example when a
received batch goes into a reserve tank that is then circulated. The change is kept with its report
(`report_fluid.roles_json`) and holds from that report on, until another report changes it. The pit volumes, the
active, circulating and reserve totals, the fluid stock and the tank transaction history all use the status of each
report. In 15.0 a tank put into the Active system mixes its products into the active pool at the start of the day;
a tank put into Reserve keeps the active mud it holds, at the concentration of the active system.

Capacity: only the closing volume of a tank is checked: it may not be below zero or above the total capacity (a
difference the volume decimals of the well hide is not flagged). One receipt, transfer or mix may be more than the
capacity when mud also leaves the tank the same day. On screen, a receipt or mix volume that would leave the tank over
its capacity at the end of the day gives a message, and the volume typed is kept.

**Equalized tanks** (`src/stage2/equalize.js`): under "Equalized tanks", "+ Equalize tanks" takes two or more tanks of one
system (Active or Reserve, not already equalized) and a name. From that report on they are one tank everywhere (14.0
lines, tank status, measured volume, schematic, 13.0 split, Active inventory, DMR pit list) with the volumes and
capacity of its tanks added up; a line into the equalized tank is stored against its first tank. At the end of each
report the program levels and mixes the tanks: internal transfers (stored with the report, group `eq:<id>`, not
shown as lines of the day, not counted as transfers, not in the transaction history) bring all of it into the first
tank and give each tank its share by capacity, so each holds the same mud at the same level and concentration (15.0).
"Unequalize" (from that report on) gives the tanks their own names back, each with its share; nothing moves. The
change is kept with its report (`report_fluid.equal_json`: added groups and removed group ids). Validation: at least
two tanks of this well, one system, a name, a tank in one equalized tank only.

Delete: every × (remove a line, a tank of a split, a row) asks "Delete / Remove …? OK deletes it. Cancel keeps it."
before anything is taken off (`renderer/well/core.js`).

"Tank transaction history" lists every movement of one tank over the saved reports (initial volume, receipts,
transfers, losses, transfers out, adjustments, products from 13.0, hole fill) with the running balance (`fluidTankLedger`).

**Tank schematic** (14.0, under "Volume by pit"): every tank drawn filled to its closing volume ÷ capacity, grouped
into the Active system (with the hole) and Reserve; colour by status (blue Active, amber Reserve, grey hole, red over
capacity), fill % (green, orange at 90 % or more, red over 100 %), the change today, the fluid type colour of the Well
configuration, and the product concentration in each tank (mass of the product in the tank ÷ its volume, from the 15.0
mass balance with the lines as on screen) in the unit chosen for each product; one product or all products.

## 15.0 Product concentration

A section of the daily report after 14.0, worked out from 13.0 Product inventory and 14.0 Fluid inventory (the lines
on screen for the report being edited, the saved lines for every earlier report). The 14.0 cards also show the
**Active pit volume** (Active and Suction pits, without the hole).

- **Mass balance.** The active system (Active and Suction pits and the hole) is circulated, so it is one well-mixed mud;
  every other pit is mixed on its own. Products consumed into a pit add their mass (pack size × quantity; liquids ×
  SG); whole mud received adds the products of its fluid master formulation; base fluid and water add volume only
  (dilution). Every transfer, loss, dumping and transfer out takes its volume at the concentration of the pit (or the
  active system) it leaves, in the order of the lines. Corrections keep the concentration. The calculated hole takes
  its change from the fill pit; on the first report the hole is full of mud at the active system's concentration.
- **Figures per product:** added today (quantity and mass), daily concentration added (mass added to the active system
  ÷ its closing volume), retained concentration at the opening and closing (mass ÷ volume of the active system),
  reserve concentration, cumulative concentration added (all mass added ÷ all mud built: initial pit volumes, whole
  mud, base fluid, water, product volume) and interval concentration (mass added in the hole section ÷ volume at its
  start + mud built in it).
- **Mass balance check** per product: opening + added + with whole mud − lost − dumped − sent out + volume correction =
  closing; transfers between active and reserve shown. Every source line (13.0 or 14.0, report and line number) with
  the product mass it moved.
- **Calculation method and unit** per product of a well (`product_conc_config`): solids by mass (lb/bbl, ppb, kg/m³,
  g/L), liquid additives by volume (gal/bbl, vol %: need the product SG or density), dissolved chemicals (mg/L, or
  ppm by weight = mg/kg of mud: needs the mud weight of 10.0). Default: liquid pack → liquid; salts, lime, caustic,
  chlorides → dissolved; others → solids.
- **Warnings** instead of zeros: no pack size or SG (mass unknown), consumption without a pit, a unit that needs a
  density or mud weight that is missing, volumes that differ from 14.0, more taken out than is in a pit.
- **Nothing stored but the method and unit:** every figure is worked out again from the saved transactions, so editing
  or saving a report again never counts anything twice.
- **RECAP → Product concentration:** trend of a product over the reports of the well (chart and table), by hole
  section, and the wells of the rig; Excel export.

## 16.0 Hydraulics

- **Daily report → Hydraulics → 16.0 Hydraulics**, laid out like the daily mud report sheet: Rheology / Hydraulics by
  annular section (type, length, annular, critical and drill string velocity, drill string and annular pressure
  loss, flow regime), Pressure losses (total, bit, drill string, annulus, downhole tools, motor: value and %),
  ECD / ESD with and without cuttings at the casing shoe and at TD, Bit data / fluid properties (jet velocity,
  HHP / HSI, PV / YP, n and K) and Circulation (strokes and minutes surface to bit, bottoms up, surface to surface,
  pits).
- Read from the report: hole and drill string (1.0 to 5.0 with the BHA), nozzles and bit size (4.0), ROP (9.0), mud
  weight and Fann readings of the chosen mud check (10.0, the last one by default), flow rate and SPM (11.0), active
  pit volume (14.0) and TVD from the actual survey (else the planned survey, else MD). Entered on 16.0: the mud check,
  the motor and downhole tool pressure losses and the cuttings density (SG 2.6 by default).
- Equations: API RP 13D power law (`src/services/hydraulics.js`, the header lists each one). Total pressure loss
  includes the surface equipment (case 4 by default). The bit loss uses a nozzle coefficient of 0.95 (ρ Q² / (10858 TFA²)).
  Nearly equal 600 and 300 rpm readings (n under 0.2) are flagged: the friction factor is then very small and the drill
  string loss reads low. ESD has no downhole temperature or pressure correction.
- The inputs and the results are kept with the report when it is saved (`report_hydraulics`).

## Transaction history and undo (14.0 and 15.0)

- **14.0 Fluid inventory → Transaction history** (the sixth button after Adjustments) and **15.0 Product
  concentration → Transaction history** list the saved lines of 13.0 Product inventory and 14.0 Fluid inventory:
  this report or all reports of the well, product lines, fluid lines or both, with a search.
- **Undo** (with an optional reason, typed on the line) takes the line out of its report and saves that report again
  through the normal save: stock, pit volumes, daily cost and concentrations of that report and the reports after it
  are worked out again without it. The line goes to **Undone transactions** with who undid it, when and why;
  **Restore** puts it back at the same place in its report. Both are in the audit log.
- Only saved lines are listed; a report with unsaved changes on screen must be saved before its lines are undone.
  A line is either on its report or in the undo log, never both, so nothing is counted twice.

## RECAP

A tab of the daily report after the Casing Master, for the well of the report. Export to Excel and Print on each.

- **Interval / section link.** Every consumption line of 13.0 Product inventory, and every receipt, transfer, loss and
  transfer out of 14.0 Fluid inventory, has an "Interval / section" choice: a hole section of the well, or "Report
  section" (the default), which follows the hole section of the report header.
- **Interval / section cumulative usage** (from the first report up to the chosen report, default all): the report
  header (date, number, section, month, well, rig, field, location, operator, contractor, formation, MD, TVD,
  inclination / azimuth, bit depth, reps, spud date, fluid system, activity); per product the unit size, the well's
  price, the quantity per hole section, the total quantity and the cost (quantity × the price kept with each line);
  cost per section. Fluids per section: whole mud, base fluid and water received, losses (downhole, solids control,
  surface, dumped), backload and sent out, and the whole mud cost per section.
- **Monthly product usage** (a month, or a from / to period of up to 62 days): well, rig, field, contract number,
  service order form number (typed for the print and export), ticket period; per product the unit size, unit price,
  the quantity of each day (by report date), total used and chemical cost; the cost of each day.
- **Monthly fluid transactions** (oil based mud tracking sheet): whole mud delivered (receipts with a fluid of the
  fluid master) and backload (transfers out) line by line: date, report, fluid type, source / destination, mud weight
  (fluid master), unit rate (unit price ÷ price unit, per volume unit), volume, cost and the delivery / backload note
  (the line's reference); totals, net delivered, and base fluid and water received. A transfer out with a fluid keeps
  its unit rate (default the master price) for the value of the backload; the daily cost is not credited.
- Reports saved before 13.0 existed (product lines only) count for the hole section of their report.

## GENERATE DMR

A tab of the daily report after RECAP. It makes the daily report in the company's Excel format: the WBM layout for a
water based mud, the OBM layout for oil and synthetic based mud (by the mud type of 2.10, which can be overridden). The
templates are `src/stage2/dmr-templates/dmr-wbm.xlsx` and `dmr-obm.xlsx`, made from filled-in sample reports by
`node build/make-dmr-templates.js <wbm sample> <obm sample>` (every data cell emptied, no text of the samples kept). The
workbook keeps the layout, styles, logo, print setup and named ranges; the values are written as text with the
decimals of the format, in oilfield units (ft, in, bbl, ppg, psi, lb/100ft², °F, lb/bbl, gpm, lbf).

- **From the report:** header (well master, 2.1), drill string from surface (BHA), casing and open hole (2.0), bit and
  nozzles, mud checks 1 to 3 with the plan of the mud programme interval, solids analysis, product usage (13.0 used
  today and whole mud received at a price), hydraulics (16.0), drilling parameters, pumps (11.0), solids control
  (12.0), cuttings (depth drilled × bit size), engineers (personnel e-mail and phone), the inventory page (13.0 stock,
  15.0 concentrations, 14.0 pits, 8.0 time breakdown). The inventory page lists only the products with stock at the end
  of the day or received, used or returned today, and only the pits that hold fluid or had a movement today (the
  active pits of the DMR page too).
- **Active volume balance:** the active pits and the hole (tank status at the start for the starting volume, at the end
  for the final volume); transfers inside the active system cancel; moves from or to reserve pits, hole fill from a
  reserve pit, tank status changes and adjustments are "Received from reserve / other" or "Transfer to reserve";
  losses by type from active pits and the hole. Start + additions − transfers out − losses = final. "Cum. Int." is the
  sum over the reports of the same hole section up to this one; the inventory page adds the whole well.
- **WBM:** excess lime = 0.26 (Pm − Fw·Pf); dissolved solids = brine % − water %. **OBM:** excess lime = 1.295 × POM;
  salt %, WPS, salt mg/L (whole mud), brine density and content from 2.10; the salt rows are named after the salt.
  K+, make-up water chlorides, fine / coarse LCM and water activity come from the additional properties of that name.
- **Typed in the daily report and on the tab** (table `report_dmr`, one row per report; each place saves only its own
  fields): **17.0 User remarks** (fluid treatment remarks and daily operational remarks; "Fill from report" starts them
  from the products and fluid moved, and the time breakdown); **18.0 Daily service charges** with two tabs, daily mud
  engineer service (5 rows) and daily services (9 rows), as quantity × rate, carried to the next report (services
  without the quantity); on the GENERATE DMR tab: project ID (default the contract reference, then carried from the
  previous report), pump pressure and BHCT.
- **Costs:** product cost = products used × price kept with the line + whole mud received at a price; section and
  cumulative product cost as the RECAP; engineering cost per day, section and well; total = product + engineering +
  services. The currency is the well's reporting currency.
- **Look:** navy section bars, pale label cells, navy frames and light grey rules, a print footer (sheet, date
  printed, page x of y); mud values outside the mud programme are red and bold; the sheets are not locked.
- Warnings list what does not fit the format (more than 3 checks, 12 active pits, 15 product lines, 50 products ...)
  and an active balance that does not close. Code: `src/stage2/dmr.js`, `src/services/xlsxfill.js` (cells of an
  existing workbook filled without changing anything else); window: `renderer/well/views-dmr.js`; 17.0 and 18.0:
  `renderer/well/views-remarks.js`.

## Technical notes

- Canonical units: mm for diameters, m for depths and lengths, kg/m, kN, m/hr, mm². New quantities in
  `src/services/units.js`: `force` (kN, klb, lbf, tonf), `linear_weight` (kg/m, lb/ft), `rotary_speed`, `area`,
  `time_hours`.
- `src/services/bha.js` (shared with the window): `classify`, `stringDepths`, `tfaMm2`, `matchMaster`, `validate`.
- `src/stage2/schema.js` (v5 tables, API casing table), `casing.js`, `drillstring.js`, `report2.js`;
  window: `renderer/well/schematic.js`, `renderer/well/views-stage2.js`.
- The legacy `reports` columns (md, tvd, activity, engineer) are kept in step when Stage 2 is saved; the old
  `mud_checks` table (report list and dashboard) is kept in step when 2.10 is saved.
- `src/services/mudcalc.js` (shared with the window): the 2.10 calculations; `src/stage2/mud.js`: storage. New unit
  quantities: `cake_thickness` (1/32 in, mm), `titration` (mL), `consistency` (lb·sⁿ/100ft², Pa·sⁿ, dyne·sⁿ/cm²).
- PDFs: text PDFs only; a scanned PDF is refused with a message (save the page as a picture to use OCR).
- `src/services/bhaextract.js` reads BHA layouts into the import's sheet format; `src/services/ocr.js` finds ruled
  table grids in a picture and reads each cell with tesseract.js (English model `4.0.0_best_int`, shipped with the
  program, no internet needed). Workbooks that report a million formatted rows are read up to the last row with data.
- `src/stage2/recap.js`: the RECAP figures and the Excel workbook (ExcelJS); window: `renderer/well/views-recap.js`.

## Company and customer logos

Well configuration has a "Logos" panel with two tabs, Company logo and Customer logo: upload a PNG or JPEG (up to
2 MB), see it, replace or remove it. GENERATE DMR puts the company logo in the top left corner and the customer logo in
the top right corner of the DMR page and of the inventory page, centred and scaled to fit with its proportions kept
(`src/services/xlsxlogo.js`); without a customer logo the template's picture stays. Table `well_logos`
(well, kind, file name, type, width, height, picture); `src/stage2/logos.js` (`getWellLogos`, `saveWellLogo`,
`deleteWellLogo`).

## Database (version 22)

`casing_master`, `drillstring_master`, `bha` (well_id NULL = BHA Master; status Draft/Approved; source, source file,
copied_from, import batch), `bha_components` (seq 1 = bit), `report_s2` (one row per report), `report_casing`,
`report_openhole`, `report_bit` (nozzles JSON, TFA), `report_time`. The upgrade from version 4 runs in one
transaction; the SI unit profile gets the new quantities. Version 6 adds `report_mud` (one row per report: fluid
type, salt, densities, model, the checks as JSON in canonical units). Version 7 adds the actual survey tables;
version 8 adds `report_pumps` (one row per report: each pump's configuration copy and SPM as JSON); version 9 adds
`equipment_screens` (mud cleaner screens), `number_of_screens` and `screen_type` on `solids_control_equipment`, and
`report_solids` (one row per report, JSON); version 10 adds `report_inventory_tx` (one row per transaction),
`report_inventory` and `pack_size` / `pack_unit` on `products`; version 11 adds `report_fluid_tx` (one row per fluid
movement, locations as a pit id or `hole`, volume in m³) and `report_fluid` (one row per report: treatment volume on
or off, measured volumes as JSON); version 12 adds `fluid_id`, `fluid_label`, `unit_price` and `price_unit_m3` on
`report_fluid_tx`, and `fill_loc`, `hole_m3`, `hole_fill_m3` and `hole_json` (the calculated hole volume) on `report_fluid`; version 13
adds `section_id` (the interval / section of the line; empty = the report's hole section) on `report_inventory_tx` and
`report_fluid_tx`; version 14 adds `product_conc_config` (calculation method and unit of a product for a well); version 15 adds
`tx_undo_log` (undone 13.0 / 14.0 lines: report, kind, line number, the line as JSON, reason, undone and restored by and at); version 16 adds `report_hydraulics` (16.0: mud check, motor and tool losses,
cuttings density and the results as JSON) and the velocity, jet velocity, power and HSI units; version 17 adds
`roles_json` (tank status changes) on `report_fluid`, `grp` and `grp_total_m3` (receipt split over tanks) on
`report_fluid_tx`, and `weighting` and `extra_json` (additional properties) on `report_mud`; version 18 adds cemented casing, the 3.1 fluids
other than mud and the receipt concentrations; version 19 adds `report_dmr` (GENERATE DMR: project ID, treatment,
comments, pump pressure, BHCT, engineering and services lines as JSON); version 20 adds `grp` and `system` (consumption
into the Active or Reserve system, shared over its tanks) on `report_inventory_tx` and `well_logos` (company and
customer logo of a well); version 21 adds `equal_json` (equalized tanks) on `report_fluid`; version 22 adds `category`, `capacity_m3m`,
`displacement_m3m`, `source` on `drillstring_master` and `collapse_kpa`, `burst_kpa`, `body_yield_kn`, `joint_json`,
`capacity_m3m`, `displacement_m3m` on `casing_master`, the unit quantity `pipe_capacity`, and loads the tubular database
and the standard downhole tools.

## API

| Permission | Methods |
|---|---|
| read | `listCasingMaster`, `listDrillStringMaster`, `listBhas`, `getBha`, `getReportS2`, `validateReportS2`, `getReportMud`, `validateReportMud`, `getMudSpec`, `getReportPumps`, `validateReportPumps`, `getReportSolids`, `validateReportSolids`, `getReportInventory`, `validateReportInventory`, `getReportFluids`, `validateReportFluids`, `fluidTankLedger`, `concentrationReport`, `concentrationHistory`, `concentrationRig`, `transactionHistory`, `hydraulicsReport`, `validateReportHydraulics`, `recapReports`, `recapIntervalUsage`, `recapMonthlyProducts`, `recapMonthlyFluids`, `recapWorkbook`, `getDmr`, `generateDmr`, `getWellLogos` |
| edit | `saveCasingMaster`, `setCasingStatus`, `addApiCasingSizes`, `saveDrillStringMaster`, `setDrillStringStatus`, `saveBha`, `copyBha`, `deleteBha`, `saveReportS2`, `saveReportMud`, `saveReportPumps`, `saveReportSolids`, `saveReportInventory`, `saveReportFluids`, `saveConcConfig`, `undoTransaction`, `restoreTransaction`, `saveReportHydraulics`, `saveDmr`, `saveWellLogo`, `deleteWellLogo` |
| approve | `approveBha` |

Import modules: `casing`, `drillstring` (Excel), `bha` (Excel or text PDF, well scoped).

## Spell check (build 77)

- Electron's checker, en-US; on Windows it is the Windows spell checker. Words all in capitals are never flagged. On a PC
  without English (US) in Windows, Electron downloads a dictionary on first use (needs internet once).
- Checked: the 17.0 remarks boxes, every multi-line text box, and one-line remarks, notes, comments, reason and geological
  description fields (`renderer/well/spell.js`). Text already in a box is underlined after the first click in it.
- "ABC ✓" in the remarks toolbar and "Check spelling" in the right-click menu switch it on / off everywhere (localStorage `dmrSpell`).
- `src/spell.js`: the right-click menu. "Add to dictionary" writes to the Windows dictionary of the user
  (`%APPDATA%\Microsoft\Spelling`), shared with other programs, and Electron cannot take a word out of it again. So the mud
  terms are offered in the menu and never added without asking. Do not press it in automated checks.

## LGS corrected for CaCO3 (build 78)

- 10.0 Mud properties, optional per fluid: tick "LGS correction for CaCO3" beside the LGS SG, set the CaCO3 SG (default 2.70)
  and type the CaCO3 concentration of each check (concentration unit of the unit settings, ppb in oilfield units).
- CaCO3 (%vol) = [CaCO3 ppb ÷ (CaCO3 SG × 350)] × 100; corrected operational LGS = reported LGS (solids analysis) − CaCO3 (%vol)
  (`src/services/mudcalc.js`). Worked example: LGS 11 %, 30 ppb, SG 2.70 → 3.175 %vol, 7.83 %vol (`test/caco3.test.js`).
- More CaCO3 than LGS is a warning and leaves the corrected LGS blank. The mud programme LGS specification still judges the reported LGS.
- Schema v36: `report_mud.caco3_on`, `report_mud.caco3_sg`; the concentration is `caco3` in `checks_json`. The option and SG
  carry to the next report; a new check takes the CaCO3 of the check before it.
- DMR: when ticked, "LGS corr. for CaCO3" (%) on the free row of the mud checks (OBM row 71, WBM row 81).

## Master product list download (build 78)

- "Download master list" on Master inventory (Well management · Step 2) and on Product list. `exportProductMaster(filter)`
  (read permission) writes an .xlsx with the import template's columns (`listWorkbook` in `src/services/importer.js`), so the
  file can be edited and imported back; an About sheet gives the date, row count and any filter.
- On the Master product list tab the search, category and status filters in use apply (file name ends `-filtered`);
  from the other tabs and from Product list every product is saved.

## Programme document read at once (build 79)

- "Read programme PDF" (Well configuration), "Fill from programme PDF" (well form), "New well from programme PDF" (Well Master).
  `programmeDocRead(wellId|null, file)` reads the file once (`engine.readDocument`), opens one import session per part with
  `_openImportSession(module, …, { quiet: true })` (pddp, formations, mudprog, bha) and previews each; `src/services/progdoc.js`
  splits the document into numbered chapters (page furniture left out, list items such as "2. X-mas tree…" after chapter 8
  are not chapters), reads label / value pairs outside table zones, and suggests Well Master fields.
- `programmeDocApply(token, { well, keepInfo })` saves the ticked well fields (creates the well when there is none, then moves
  the part sessions to it) and keeps the chapters in `well_programme_docs` (schema v37, part of the well file); the parts are
  then committed with `importCommit` on their own tokens, so each has its own history and undo.
- Extraction changes (`src/services/extract.js`, `document.js`): a table row printed far below a tall remark cell still
  belongs to the table; casing strings marked existing above a sidetrack window are not hole sections (named in the first
  drilled section's remarks); an open hole line giving a completion size takes the listed hole size that fits inside the
  casing above; hyphens of words broken over lines are joined; when there is no mud programme table, the mud system and the
  mud weight window per section become the mud programme intervals.
- Tests: `test/progdoc.test.js` (a sidetrack PDDP made with `test/pdfmaker.js`).

## Mud for the hole shared by the program, volume balance in plain words (build 92)

- 14.0 Hole volume: the table with a volume per tank is gone. The user picks the Active or the Reserve system;
  `shareFill` (`src/stage2/reportfluids.js`) takes the hole fill from the part of a mix put into the hole first, then from the
  tanks of the system in proportion to what each holds, never below empty (`fill_short_m3`: what is missing, one error).
  Mud back from a smaller hole goes into the room left in the tanks. A new report starts on the Active system.
- `fill_json.dist` is `[]` for a fill shared by the program. Volumes typed per tank before are kept as saved; when they no
  longer add up to the hole fill they are flagged, with a button to have the program share it.
- Mixing, + Hole: a calculated hole takes what is left of the mix after its tanks; the rest comes from the tanks
  (`mixHoleSplit`), so it also works with no volume to mix and is no "more than mixed" error.
- "Today's volume balance" at the top of 14.0 is always shown (`balanceToday`): start of the day + in − out = end of the
  day, and the same by system. "Check volume balance" lists only what to correct, each with a button.
- Tests: `test/build92.test.js`.

## Tests

- `npm test`: tests pass: whipstocks, mills and UBHO subs (loaded, upgrade from version 37, a milling BHA without a bit) in `test/build81.test.js`; the CaCO3 LGS correction in `test/caco3.test.js`; the master product list download and re-import in `test/productexport.test.js`; the right-click spelling menu in `test/spell.test.js`; the tubular database and downhole tools (loaded, conversions, loading again keeps
  own values) in `test/tubulars.test.js`; equalized tanks (one tank, levelled and mixed, carried to the next report, unequalized
  with each share, the checks) and the tank capacity on a receipt in `test/equalize.test.js`; consumption into a system shared over its tanks (stock, cost, volume and mass per tank,
  concentration, errors, undo), a receipt into the Reserve system and the DMR logos in `test/sysdist.test.js`; the DMR workbook checked cell by cell (header, volume balance, mud checks, products,
  costs, inventory page) in `test/dmr.test.js`, receipts distributed over tanks, tank status changes (volumes and concentration) and non-weighted mud, WBM salt and additional properties in `test/tankroles.test.js`, hydraulics worked by hand in `test/hydraulics.test.js`, transaction history, undo and restore in `test/txhistory.test.js`, product concentration in `test/concentration.test.js`, RECAP and the interval / section link in `test/recap.test.js`, hole volume and fluid inventory in `test/reportfluids.test.js`, product inventory in `test/reportinventory.test.js`, solids control and mud cleaner screens in `test/reportsolids.test.js`, mud pumps in `test/reportpumps.test.js`, hole sections and actual survey in `test/wellpath.test.js`, mud properties in `test/mud.test.js`, Stage 2 in `test/stage2.test.js`, BHA layouts (rig worksheet, joint-by-joint, directional,
  design export, work string PDF, picture grid) in `test/bhaformats.test.js`; synthetic look-alike data only.
- `node test/ui/stage2.js [screenshotDir]`: browser run of Casing Master with API sizes, Drill String Master entry
  in oilfield units, BHA tally import, BHA editor and approval, a BHA picture read by OCR, report sections 1.0 to 14.0 (numbering and groups, fluid inventory: whole mud from the fluid master with its cost, transfer, downhole loss made up from the active pit, hole volume calculated after the open hole size is entered, fluid stock, measured volume booked; active inventory; product inventory: receipts, consumption by pit, transfer out, closing stock, volume added and cost, solids control: screens, hours, shaker load and densities, mud cleaner screens in the configuration, mud checks in oilfield units, six-check limit, fluid and salt types, mud pumps: SPM above the maximum flagged, two pumps at 100 SPM = 992.9 gpm), adding casing, all six
  schematic views, PNG and PDF export (file signatures checked), save. Passes with no browser errors.
- `npm run test:ui` (Stage 1 workflow) still passes.

## Build 93: 13.0 Daily transaction

- 13.0 Product inventory and 14.0 Fluid inventory are one section on screen, **13.0 Daily transaction**; Tank schematic is now
  14.0. The internal keys (`2.13`, `2.14`), tables and checks are unchanged (no schema change); `navOf` puts both under one
  entry of the menu and `TXN` (`renderer/well/views-stage2.js`) lists the choices of the drop-down.
- Drop-down: Daily product usage, Daily product received, Daily product return, Volume transaction, Daily losses, Adjustment.
  Volume transaction: Receive whole mud, Return mud, Tank transfer, Empty ACTIVE / RESERVE, Mud conversion, Mixing (new mud).
  Adjustment: Product stock, Mud volume.
- **Entered today** lists every transaction of the report (products, mud, mixes, conversion): click to open, × to remove.
- **Empty ACTIVE / RESERVE** (`mountEmptyBox`) writes ordinary lines: tank transfers (into tanks with room), mud returned, or one
  loss (Dumped). When emptying some tanks would change how the mud for the hole is shared, the share worked out before is kept
  as `fill_dist`, so the volumes confirmed do not change.
- Stock, volume by pit, mud for the well, equalized tanks and the other tables fold away (`foldBox`); a check opens the part it
  points to.

## Build 94: second drop-down and the volume balance

- The choices of a Volume transaction (and of an Adjustment) are a second drop-down (`#txSub`) beside the first, with the
  number entered today and one line on what the choice is for.
- **Volume balance line** (`balanceLine`, `balanceSum`) under the drop-downs of every transaction, products included: start of
  day + in − out = should be; in tanks and hole (the measured volume where one was typed); difference. Always 2 decimals or
  more, whatever the volume decimals of the well (`bv`).
- Check `opening` (`_openingCheck`): each tank and the hole start with what the report before ends with. The report before is
  worked out again as it stands, so a BHA, casing or tank changed after it was saved shows. "Update report #N"
  (`fluidCarryCheck`, `fluidCarryUpdate`) works the earlier reports out again after a confirmation listing the volumes;
  their typed lines and entry times are kept.
- A tank emptied to 0 on screen (`trims`) now opens at 0 on the next reports (`_carriedTrims`); before, it opened a little below
  empty. The tank history shows it as "Rounding". The check of the tank movements counts the trims (it reported them).
- Measured volumes: "Book the difference" works the correction out until the closing equals the measured volume
  (`bookMeasured`: the share of the hole is kept, one correction per tank), "Book all the differences" for all tanks.
  Equalized tanks measured as one tank are part of the check.
- Mud for the hole (`shareFill`): the mix part is never more than its tank still holds. When losses of a system leave a tank
  out of range, the share is worked out again with the losses counted. Reports already in range keep their figures.
- "Correct N for me" does every correction the program can make by itself.
- No schema change. Tests: `test/build94.test.js`.

## Build 96: well profile schematic in 1.0 Well information

- 1.0 shows the **Well profile schematic** under the fields (`renderer/well/views-wellschematic.js`): depth scale, formations,
  casing strings with their cement and shoes, open hole, fluids of 3.1, current depth. It is drawn again as 1.0 is typed.
- **With BHA / Without BHA**: with it, the drill string is drawn in the hole at its depth and the BHA is enlarged beside the
  well, one row per component. The choice is remembered on the computer (`localStorage`, `wellSchematicBha`). When no BHA is
  chosen, or it is out of the hole, the well is drawn without it and a line says why.
- Depths are to scale along MD (a deviated well is drawn straight); diameters have their own scale.
- Export PNG and PDF (landscape when the sheet is wider than tall).
- Display only: no schema change, no change to any calculation. Tests: `test/build96.test.js`.

## Build 97: look of the program and navigation panel

- `renderer/theme.css` (loaded last) holds the look of the window frame and of the pieces every page shares. The colours are
  the variables at the top of `styles.css`, taken from the program's icon (navy, teal, mud), for light and dark.
- Navigation panel: the same pages in six groups that open and close (Daily reporting, Well setup, Well programme, Rig
  equipment, Products and people, Administration). The group of the open page is always open. Ctrl+B or the button at the
  top left narrows it to icons; under 1280 px wide it starts narrow. The choices are kept.
- Top bar: where you are, Find, light / dark, account (password, sign out), Close.
- Find (Ctrl+K, `renderer/shell.js`): pages, report sections 1.0 to 18.0 and the daily reports of the well. In an open
  report a section opens in place, so nothing typed is lost.
- Daily report: Save report and "Unsaved changes" are in the tab strip that stays at the top. One previous / next day
  switcher (it was there twice).
- No figure, calculation or saved data changes.

## Build 98: monthly tickets in RECAP

- RECAP → **Monthly tickets** (`renderer/well/views-tickets.js`, `src/stage2/tickets.js`): the Service Ticket with the monthly
  consumption, the Engineering Service Ticket and the OBM Tracking sheet of a month, filled from the saved daily reports,
  previewed, and saved in the company's Excel layouts (one file each, or all three).
- **Service ticket**: product usage of 13.0 per day. The price is the one kept with each usage line; a product used at two prices
  has two lines. Names, KOC descriptions and pack sizes follow `ticket-koc.js`. Parts of a mix kept per tank (102.999) are
  written as the whole number meant (103).
- **Engineering ticket**: the engineers of the report header, at most one day each per date, with the rate of 18.0. A date where 18.0
  charges another number of days is listed under "Please check". Days can be changed and people added for the ticket only.
- **OBM tracking**: whole mud received and sent back (backload to the mud plant, to another rig / well), one line per date, fluid,
  rate and note number, in bbl. A backload without a price takes the list price of its fluid. Lines can be left out or added.
- **Never guessed**: contract, job ticket and SOF numbers, KOC names, delivery and loading note numbers, and the KOC description
  of a product not on the list. They are typed once, marked until then, and blank in the file. Contract and KOC names carry
  on to the next month; the numbers of a month are only shown as a hint.
- Templates: `src/stage2/ticket-templates/*.xlsx`, made from the company's workbooks by `build/make-ticket-templates.js` with every
  figure, name, number and price taken out. `ticketfill.js` writes the values and the formulas (with their results), so the
  files stay live in Excel. Room for 60 products, 20 engineers and 61 OBM lines per side; months of 28 to 31 days.
- Schema 41: table `monthly_tickets` (what is typed, per well and month). It goes with the well file. Tests: `test/build98.test.js`.
