# Stage 1 user manual: new well setup and master configuration

Stage 1 sets up everything a well needs before the first daily mud report: the well itself,
the products, the mud formulations, the programmes, the rig equipment, units and currency.
When the configuration is at least 80% complete (with step 1 complete), an approver approves the
setup and the well is ready for daily mud reporting.

## Signing in

The first time the program starts it asks you to create the **administrator** account.
The administrator then adds the other users under **Admin → Users and roles**.

| Role | Can do |
|---|---|
| Viewer | Look at everything, change nothing |
| Engineer | Create wells, import files, enter and edit data, save drafts |
| Approver | Everything an engineer can do, plus approve revisions, approve the well setup, archive wells and mark a step not applicable |
| Admin | Everything, plus users and roles |

Every change is recorded with your name and the time (**Admin → Audit log**).
Use **Sign out** and **Password** at the bottom of the menu. **Dark / Light** switches the theme.

There is no built-in user name or password. On the first start the program asks you to create the administrator
account (your name, a user name and a password of at least 6 characters).

**Forgotten password.** An administrator can set a new password for any user under **Admin → Users**. If no
administrator can sign in, close the program and double-click **Reset password** in the program folder (next to
`Daily Mud Report.exe`). The program opens on **Reset administrator password**: pick the administrator, type the new
password twice, then sign in with it. Only one reset is allowed per start, it is written to the audit log, and it does
not change any well data.

## The workflow

Open **Well management → New well**, fill in the form and press **Create well**. The program gives the
well its Well ID (for example `WL-2026-0001`) and opens **Well configuration**, which shows the 12 steps,
the status of each and the overall completion.

| Step | Screen | What you do |
|---|---|---|
| 1 | New well / well form | Well name, rig, client, contractor, field, location, country, type, onshore/offshore, spud date, planned TD, status, engineer, unit system |
| 2 | Master inventory | Import the product list from Excel (the template or your own product master list), or add products by hand; assign the products used on this well and set well prices |
| 3 | OBM Master | **Upload OBM Master (Excel)** fills the master list only. Tick all (header box) or some formulations and press **Add selected to well & approve**: they go into **OBM inventory for this well**, are approved and the step is validated straight away (Completed). If the well holds formulations that are not approved (older imports, or a newer revision), the screen shows **Approve all**, which approves drafts and moves the well to the current approved revision. **Remove** takes one out after a confirmation. Or mark not applicable for a water-based well |
| 4 | Drilling programme (PDDP) | Import the PDDP or two-phase programme, check the schematic, approve the revision |
| 5 | Approved mud programme | Import the mud programme, check the comparison with the PDDP, approve the revision |
| 6 | Directional survey | Import the planned survey, check the plots, approve (or mark not applicable for a vertical well) |
| 7 | Mud pits | Add each pit with its shape, dimensions and fluid type; capacity is calculated and the pit is drawn in its fluid's colour |
| 8 | Mud pumps | Add each pump with liner, stroke and efficiencies; displacement and flow are calculated |
| 9 | Solids control | Shale shakers (at most 10) with their screens, plus mud cleaners, desanders, desilters, degassers, centrifuges and mud coolers |
| 10 | Formation database | Extract formations from the PDDP, import formation tops, or type them in; approve |
| 11 | Unit settings | Choose Oilfield, SI or your own unit system for the well |
| 12 | Currency settings | Default and reporting currency, other currencies, exchange rates |

Each step can be done in any order, saved and left; everything is kept in the database and comes back
after a restart. Pick another well in the **Well** bar at the top of any step.

### Status of a step

| Status | Meaning |
|---|---|
| Not started | No data yet |
| In progress | Data is there but a mandatory check fails |
| Validation required | Data changed since the last validation |
| Completed | Validated with no mandatory problems |
| Approved | Part of an approved well setup |

If you change data on an approved well, the step goes back to **Validation required** and the
setup must be approved again. Approved data is never changed without a new approval.

## Importing from Excel or PDF

Every import step has **Download template** and **Import from Excel**. The drilling programme (PDDP), the mud
programme and the formation database also accept a PDF, so their button reads **Import from Excel or PDF**.

1. **Choose file.** For the PDDP, mud programme and formations, pick **Excel file** or **PDF document** first
   (the drop area takes either). Drop an `.xlsx`, `.csv` or `.pdf` file, or click to pick one. Old `.xls` files
   must be saved as `.xlsx` in Excel first.
2. **Map columns.** The program finds the sheet and the header row and matches columns by name. Change
   any mapping, pick the unit of each numeric column (it is guessed from the header, for example
   "MW (ppg)"), or choose another sheet or header row.
3. **Check and correct.** Every row is checked: mandatory fields, numbers, dates, units, depth overlaps,
   duplicates. Click a cell to correct it, then **Re-check**. Download the error report if you want to fix
   the file instead. Choose to import the valid rows only, or all or nothing.
4. **Done.** The summary shows how many rows were imported, updated and rejected.

The original file is stored with the import. **Import history** on each screen lists every import with its
error report, and an import that has not been approved yet can be **undone**. **Delete** removes a line from the
history (for example a failed or superseded attempt); the records that import brought in stay, so use **Undo**
first if they should go too. The deletion is kept in the audit log.

### Reading a programme document

A PDDP or mud programme does not have to follow the template. The program reads the document's own tables, whether
it is a PDF or a workbook laid out like the printed programme:

- **PDDP**: the hole-size table (section, size, from, to), the casing table (size, weight, grade, setting depth,
  formation) and the formation tops table (MD, TVD, mud weight, mud type). Each hole section gets its start and TD,
  the casing set in it, the highest planned mud weight and the mud type of the formations it crosses. Tables that
  continue on the next page are joined. A workbook with several programmes (for example pilot and horizontal) gives
  one choice per sheet in **Table or page**.
- **Mud programme**: each interval heading (for example `12¼" Hole Interval - OBM 95/5`) with its properties table
  (MW, PV, YP, gels, API and HTHP fluid loss, ES, OWR, chlorides, calcium, pH, MBT, LGS and others). An interval
  printed over two pages is one interval. When the programme is laid out one interval per page (interval summary,
  lithology tops with risks and mitigations, drilling fluid properties, products, volume summary, fluid transfers,
  shaker screens, contingency chemicals, section costs and the recommended treatment plan), every one of these is
  read: from / to / TVD / maximum inclination / casing, funnel viscosity, MBT, pH, LGS, water phase salinity (220K
  is 220,000), excess lime and KCl in their own columns, each treatment instruction as its own row, and the tables
  kept with the interval under **Interval details from the programme document**. A formation top written `###`
  has no MD and is pointed out.
- **Formations**: the formation tops table of a PDDP or mud programme.

Step 2 then shows **Read from the PDF** (or **Read from the workbook**) with what was found, and the table that was
read is selected. Everything after that is the same as an Excel import: check the mapping and units, correct any
cell, and the revision is created as a draft for review and approval.

Things to check before approving:

- When a casing table gives no hole size, the program uses the next larger hole size listed in the document and
  says so in the section's remarks. If nothing fits, the hole size is left blank for you to fill in.
- Wrapped names are joined from the lines around them; check long formation names.
- A scanned PDF (a picture of the pages, with no text) cannot be read. The program says so; import the Excel
  version or type the data in.
- Other modules (inventory, OBM, survey, engineers) import from Excel only (`.xlsx`, `.xlsm` or `.csv`).

### Reading the whole programme at once

**Read programme PDF** (Well configuration), **Fill from programme PDF** (the well form) and **New well from
programme PDF** (Well Master) read one PDDP or drilling programme for everything the program can take from it, and
show it all on one screen before anything is saved:

- **Well details**: well name, rig, field, client, contractor, country, location (or the surface coordinates when the
  document gives no location), well type (a well extension such as `ST2` is read as a sidetrack), planned TD (MD),
  planned spud date, UWI / API and AFE / contract reference, read from the document's label and value grids. Each
  shows where it was read from; a value the well already has is not ticked, and an identical one says **same**.
  The values can be corrected in the boxes before importing.
- **Hole sections**, **formation tops**, **mud programme** and **BHA**, each read as described above and shown as the
  rows that will be imported, with their notes. **Check and correct…** opens the usual import steps for that part
  (mapping, units, cell corrections). When the document has no mud programme, the mud system and the mud weight
  window of each hole section (from the formation tops table) become the mud programme intervals, to be completed
  when the mud programme is issued.
- **Sidetracks and re-entries**: casing strings marked as existing ("existing old casing") above the window are not
  hole sections. The first drilled section lists them in its remarks. An open hole line that gives a completion size
  (4-1/2" screens) takes the hole size listed in the document that fits inside the casing above (6-1/8"), and the
  completion size is kept in the remarks.
- **Programme information**: every chapter of the document (objectives, directional and survey data, logs,
  casing and cementing notes, formation hazards, offset wells, completion, other requirements, attachments) is kept
  with the well, with its labelled values and its text. Open it from **Programme documents** on the Well
  configuration page; the viewer can search the whole document.

**Import selected** saves the ticked well details (creating the well when there is none), then imports each ticked
part as a new draft revision with its own import history and undo. The original file is kept with the imports.

What is not read: drawings and pictures (schematics, plots), scanned pages without text, and the files a programme
only names as attachments (trajectory workbook, anti-collision report).

### Master lists kept in your own layout

The inventory, OBM, survey and engineers imports also read the lists as you keep them, not only the template.
Step 2 then offers **Read from workbook** first, already mapped; the original sheets stay available.

- **Product master list**: products without codes get a code made from the name (for example `MAXWET-XL`). A
  product already in the master list with the same name is updated, not added again. "Unit" and "Size" headers
  merged over two columns are split into unit of measurement (Drum, Sack, B/Bag) and pack size (55 Gal, 25 KG).
  The currency is taken from the price header ("Price KWD"). An SG of `--` is left blank and listed for you.
- **OBM / whole-mud price list**: each row ("OBM 80/20 CaCO3, MW-7.4 | Whole Mud | 1 bbl | price | contract")
  becomes one formulation with its mud system, oil/water ratio, weighting material, mud weight, fluid class,
  unit size, unit price and contract. The ID is made from contract, type and mud weight (for example
  `DEV-OBM-80/20-CACO3-MW7.4`) so a new price list updates the same formulations. A price list is not ticked
  for the well as a whole; tick the mud types you use. The OBM Master list and the "OBM inventory for this well" table show contract, unit size and unit price; the search box above the list filters it. The price list states no currency, so the price is shown without one until a currency column or a "Price KWD" style header is given.
- **Planned wellpath report** (planning software export): the station table is found under the report header,
  with its units from the row under the headers (`[ft]`, `[°/100ft]`). TVDSS, grid coordinates, latitude and
  longitude, toolface and comments are kept. Two stations at the same depth (a casing point and a KOP marker)
  become one, keeping both comments. The section azimuth is set on the survey, and the report header (operator,
  datum, magnetic model...) and its tables (location, hole and casing sections, targets, survey programme) are
  shown under **Wellpath report details**.
- **Engineers workbook**: every sheet is read, hidden ones too. The employee sheet gives employee ID, name,
  position, work location (and company, email, phone, nationality when present). People who appear only on a
  monthly sheet are added with their latest ID, position and location, and named in the notes; a name typed two
  ways ("Andrie" / "Andrei") is joined to the same person and pointed out. Each monthly sheet ("Jan-24",
  "January 2025", "May-2026") gives that month's rota for every engineer: the code for each day (KJ, KO, STB, D, as
  explained in the sheet's legend), the day totals and the remarks ("Office support"). The month is taken from the
  sheet name; when the month written inside the sheet differs, the notes say so. A sheet with names only (no day
  columns) adds people but no rota.

Ranges in the mud programme can be written as `18-24`, `<4`, `>500`, `max 4` or a single value.
`N/C` (no control) and `N/A` are read as no limit.

## Revisions: drilling programme, mud programme, survey, formations

These four are kept as revisions.

- An import or **Enter manually** creates a **draft** revision. A draft can be edited in the table on screen:
  type, add or delete rows, move rows, or paste a block copied from Excel into any box. **Save draft** keeps it.
- **Approve revision** (approver) makes it the approved revision. The previous approved revision becomes
  **superseded** and stays readable in the revision list.
- An approved revision is read-only. **New revision from this** copies it into a new draft to change.

Every row shows where it came from: imported, manual, edited, extracted or copied. Values the program
calculates are marked **calc** and kept separate from imported values.

### Survey

Imported MD, inclination and azimuth are kept as given. TVD, north/east, vertical section, dogleg,
build and turn are recalculated by the minimum curvature method in separate **calc** columns. If the file
gave a TVD that differs from the calculated one by more than 1 m, the screen warns. The five plots are
plan view, vertical section, inclination, azimuth and dogleg severity.

### Formations

**Extract from PDDP** reads a formation tops sheet in the PDDP workbook if there is one; otherwise it uses
the formations listed against each hole section and warns that the depths need checking. The result goes
into a draft for you to complete. Missing bases are taken from the next formation's top. Lithology colours
and patterns can be changed with **Edit lithologies**.

## Engineers

**Well management → Engineers** lists the drilling fluids engineers and supervisors by employee ID: search,
add, edit, deactivate (an engineer on a well is never deleted). **Import from Excel** reads the template or your
roster workbook (see above); a second import updates people by employee ID, and blank cells keep what is there.
The well form's engineer box offers the active engineers with their ID and position. A new engineer with an
employee ID or name already in the list is refused. **Monthly rota** shows every engineer's days for a chosen month,
coloured by code, with totals and remarks; opening an engineer shows their month-by-month totals. Importing the
workbook again replaces the months it holds, and undoing that import brings the earlier months back.

## Equipment

**Pits.** Shapes: square, rectangular, vertical cylinder, horizontal cylinder. Each pit has a fluid type and is
drawn in its colour: Oil Based Mud dark brown, Synthetic Based Mud light brown, Water Based Mud light yellow and
Completion Fluid light blue. **Fluid colours** changes these colours (every pit of that fluid follows) and adds
fluid types such as brine. **Use its own colour** gives one pit a colour of its own. The form shows only the
dimensions the shape needs and calculates the capacity as you type. A manufacturer capacity, when given,
is used instead. Drag pits in the layout to change their order. The totals show system, working, dead,
initial, usable and available volumes.

**Pumps.** Triplex, quintuplex and duplex. Displacement per stroke is calculated from liner, stroke and,
for duplex pumps, rod diameter; a manufacturer displacement, when given, is used instead. Tick **In service**
and set the SPM to build the active pump set; the totals show theoretical and effective flow and utilisation.

**Solids control.** Up to 10 shale shakers per well, each with 0 to 12 screens (mesh, API number, opening,
type). Other equipment is grouped by category with the number of units and capacity.

## Units and currency

All values are stored internally in SI units. The unit system only changes how values are shown and typed,
so switching it never changes data. The Oilfield and SI systems are fixed; **Make a user-defined copy** to
choose your own units per quantity.

Exchange rates are kept as history: a new effective date adds a rate and older rates stay, so earlier reports
keep their values. When only the opposite pair is entered, its inverse is used.

## Validation and approval

**Validate and approve** runs every check and lists them per step: ✕ is a mandatory check, ! is a warning that
does not count. The setup % is the average of the twelve steps, each step's % being its share of mandatory
checks that pass (a step marked not applicable counts as 100%).

An approver can press **Approve and save Well Master** once:

- the setup is **at least 80% complete**, and
- step 1 **New well information** is complete (well name, Well ID, rig, client, contractor, field, location,
  country, well type, onshore/offshore, planned spud date, planned TD, well status and engineer).

Below that the button is disabled and a yellow **Approval is blocked** box says why and lists, step by step,
what is missing. From 80% the open items are listed in a blue **Still open** box; approving asks for a
confirmation naming them, and the approval (with its % and the open items) is recorded in the audit log.
Completing an open item later sends the setup back to **Validation required**, to be approved again.

The program saves a snapshot of the full configuration as a numbered configuration revision and shows:

> **WELL SETUP COMPLETED SUCCESSFULLY**
> All mandatory well configurations have been validated and saved. The Well Master Database is now ready for Daily Mud Reporting.

**PROCEED TO DAILY MUD REPORTING** opens the daily reports for the well.

## Well Master

**Well management → Well Master** lists every well with its setup status and completion. Search by name,
Well ID, rig, client or field. **Duplicate** copies a well's equipment, products, formulations, units and
currency into a new well; programmes, survey and formations are copied only if ticked, and arrive as drafts.
**History** shows every change, each approved configuration (downloadable as JSON) and every import.
**Archive** (approver) hides a well from the list without deleting anything; **Restore** brings it back.

## Wells created before Stage 1

Existing wells and reports are kept. When the new version first opens the database it makes a backup copy
next to it (`mudreport.db.v1-backup-<date>`), gives each well a Well ID and marks it **Legacy**.
Their daily reports keep their original units.


## Deleting

Every delete or remove (reports, wells, products, import history lines, pits, pumps, shakers, equipment,
unit profiles, draft revisions, grid rows, mud checks, BHAs, BHA components, casing, nozzle and time rows, OBM in a
well) asks for confirmation first; Cancel leaves the record as it was.
