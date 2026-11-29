# Stage 1 user manual: new well setup and master configuration

Stage 1 sets up everything a well needs before the first daily mud report: the well itself,
the products, the mud formulations, the programmes, the rig equipment, units and currency.
When every step passes its checks, an approver approves the setup and the well is ready for
daily mud reporting.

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
| 2 | Master inventory | Import the product list from Excel, or add products by hand; assign the products used on this well and set well prices |
| 3 | OBM formulations | Import formulations, approve them, and tick the ones used on this well (or mark not applicable for a water-based well) |
| 4 | Drilling programme (PDDP) | Import the PDDP or two-phase programme, check the schematic, approve the revision |
| 5 | Approved mud programme | Import the mud programme, check the comparison with the PDDP, approve the revision |
| 6 | Directional survey | Import the planned survey, check the plots, approve (or mark not applicable for a vertical well) |
| 7 | Mud pits | Add each pit with its shape and dimensions; capacity is calculated |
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
error report, and an import that has not been approved yet can be **undone**.

### Reading a programme document

A PDDP or mud programme does not have to follow the template. The program reads the document's own tables, whether
it is a PDF or a workbook laid out like the printed programme:

- **PDDP**: the hole-size table (section, size, from, to), the casing table (size, weight, grade, setting depth,
  formation) and the formation tops table (MD, TVD, mud weight, mud type). Each hole section gets its start and TD,
  the casing set in it, the highest planned mud weight and the mud type of the formations it crosses. Tables that
  continue on the next page are joined. A workbook with several programmes (for example pilot and horizontal) gives
  one choice per sheet in **Table or page**.
- **Mud programme**: each interval heading (for example `12¼" Hole Interval - OBM 95/5`) with its properties table
  (MW, PV, YP, gels, API and HTHP fluid loss, ES, OWR, chlorides, calcium, pH, MBT, LGS and others).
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
- Other modules (inventory, OBM, survey) import from Excel only.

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

## Equipment

**Pits.** Shapes: square, rectangular, vertical cylinder, horizontal cylinder. The form shows only the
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

**Validate and approve** runs every check and lists them per step: ✕ must be fixed, ! is a warning that does
not block approval. When no mandatory check fails, an approver presses **Approve and save Well Master**.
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
