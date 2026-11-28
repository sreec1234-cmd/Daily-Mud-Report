# Daily Mud Report

A Windows desktop app for drilling fluids engineers to write daily mud reports,
keep them in one database, and go back to view or edit any previous day.

This is phase 1: the master database and report editor. Later phases add the
Excel daily report, recap and well comparison outputs.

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

## Tests

```
npm test
```

## Project layout

```
main.js            Electron main process, opens the database, handles window requests
preload.js         Safe bridge between the window and the database
src/db.js          Database schema and all queries (SQLite through sql.js, no native build needed)
renderer/          The user interface (HTML, CSS, JavaScript)
test/              Database tests
```
