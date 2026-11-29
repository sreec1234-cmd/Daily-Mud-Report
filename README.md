# Daily Mud Report

A Windows desktop app for drilling fluids engineers to write daily mud reports,
keep them in one database, and go back to view or edit any previous day.

It now includes **Stage 1: new well setup and master configuration**. Before the first daily report,
a well is set up in 12 steps (well data, master inventory, OBM formulations, drilling programme, approved mud
programme, planned survey, pits, pumps, solids control, formations, units, currency), validated, and approved.
Approval saves the Well Master and shows **WELL SETUP COMPLETED SUCCESSFULLY** with a button that goes straight
to daily mud reporting. See [the Stage 1 user manual](docs/stage1/USER_MANUAL.md).

## What it does

- **Dashboard** (home screen): pick a well to see current depth, mud weight, PV/YP, fluid loss,
  daily and cumulative cost and volumes; trend charts for depth, mud weight, rheology, fluid loss/solids,
  cost and volumes/losses; product stock on location with days left and negative-stock warnings;
  and the most recently edited reports across all wells.
- **Product list**: master list of mud products with category, packing unit, price, SG and supplier.
  Products already used on a report are made inactive instead of deleted, so old reports stay correct.
- **Wells**: well name, rig, field, operator, type, spud date, engineers and hole sections.
- **Daily reports**: one report per well per day. Open any earlier report from the list, or step
  through days with Previous / Next, edit it and save.
  - Header: report number, date, hole section, MD/TVD, mud type, engineer, activity.
  - Mud properties: several checks per day (MW, FV, 600–3 rpm readings, gels, API/HTHP fluid loss,
    pH, Pm/Pf/Mf, chlorides, calcium, hardness, MBT, solids, O/W, ES, LGS/HGS…).
    PV and YP are calculated from the 600/300 readings.
  - Volumes: active, reserve, hole, built, received, dumped and losses.
  - Product usage: received, used and returned per product. Opening stock, closing stock,
    daily cost and cumulative cost are calculated and carry forward to the next day.
    Editing an old report updates the stock on every later day automatically.
- **Settings**: unit labels (pcf/ppg/sg, ft/m, bbl/m³), currency, database backup.

New reports carry forward the previous day's depth, section, mud type and engineer, and
take the next report number and date.

## Stage 1 at a glance

- **Sign-in and roles**: administrator, approver, engineer, viewer. Every change is in the audit log.
- **Excel import** for inventory, OBM, PDDP, mud programme, survey and formations: templates, drag and drop,
  automatic sheet, header and column detection, unit selection, preview with corrections, error reports,
  import history, original files kept, undo.
- **Revisions**: programmes, survey and formations are drafts until approved; approved data is read-only and a
  change always makes a new revision.
- **Calculations**: pit capacity per shape, pump displacement per pump type, survey by minimum curvature
  (calculated values kept apart from imported ones).
- **Visuals**: well schematic, PDDP vs mud programme comparison, five survey plots, formation column, pit layout.
- **Units**: Oilfield, SI or your own; everything stored in SI. **Currency** with exchange rate history.
- **Light and dark themes.**

Documentation: [user manual](docs/stage1/USER_MANUAL.md) · [technical](docs/stage1/TECHNICAL.md) ·
[database and ER diagram](docs/stage1/DATABASE.md) · [API permissions](docs/stage1/API.md) ·
[test report](docs/stage1/TEST_REPORT.md)

## Run it on Windows

1. Install [Node.js](https://nodejs.org) LTS.
2. In this folder:

   ```
   npm install
   npm start
   ```

The database is a single file at `Documents\MudReport\mudreport.db`.
Back it up from **Settings → Back up database**, or copy the file.
Set the `MUDREPORT_DB` environment variable to use a different file.

On the first start, create the administrator account. An existing database from the earlier version is
upgraded automatically, after a backup copy is saved next to it (`mudreport.db.v1-backup-<date>`).
Imported Excel files are kept in `Documents\MudReport\imports\<Well ID>\`.

## Tests

```
npm test          # database, calculations, imports, full Stage 1 workflow
npm run test:ui   # the Stage 1 workflow through the screens in Chromium (needs Playwright)
npm run dev:web   # developer: open the screens in a browser at http://127.0.0.1:5180
```

## Project layout

```
main.js            Electron main process, opens the database, handles window requests
preload.js         Safe bridge between the window and the database
src/db.js          Database schema and daily-report queries (SQLite through sql.js, no native build needed)
src/stage1/        Stage 1 modules: wells, imports, programmes, survey, equipment, validation, users
src/services/      Units, engineering calculations, Excel import engine
renderer/          The user interface (HTML, CSS, JavaScript); Stage 1 screens in renderer/well/
docs/stage1/       Stage 1 documentation
test/              Tests; test/ui/ has the browser harness and the screen test
```
