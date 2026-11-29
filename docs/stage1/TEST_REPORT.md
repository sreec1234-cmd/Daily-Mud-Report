# Stage 1 test report

Run on 29 November 2026, Node 22, Linux; Chromium (Playwright) for the screen test.

## How to run

```
npm test          # database, calculation, import and workflow tests (node:test)
npm run test:ui   # the whole Stage 1 workflow driven through the screens in Chromium
```

`npm run test:ui` needs the `playwright` package and a Chromium browser on the machine; it is a developer check and
is not needed to run the program.

## Results

| Suite | Result |
|---|---|
| `npm test` | 26 tests, 26 pass (9 existing daily-reporting tests unchanged, 12 Stage 1 tests, 5 document import tests) |
| `npm run test:ui` | Full workflow passes, no browser errors |

## What the tests cover

**Existing daily reporting (test/db.test.js)**: unchanged and still passing, so the stock carry-forward, report
templates, costs and dashboards behave as before.

**Stage 1 (test/stage1.test.js)**

| Test | Checks |
|---|---|
| Units | ppg to SG, 75 pcf = 10.026 ppg, 212 °F = 100 °C, gpm to m³/hr, deg/100ft to deg/30m, round trip without drift, unit names and units read from headers, wrong unit refused |
| Pits | Capacity per shape (rectangular, vertical and horizontal cylinder); half-full horizontal cylinder holds half |
| Pumps | Triplex and duplex (with rod) against the field formulas 0.000243·D²·L and 0.000162·L·(2D²−d²); quintuplex = 5/3 of triplex; manufacturer displacement overrides; effective flow |
| Minimum curvature | Vertical section then a 30° build turning to east: TVD, easting and 3°/30 m DLS match the circular-arc solution |
| v1 migration | A real version 1 file opens, is backed up, keeps its reports and units, wells get Well IDs and Legacy status |
| Roles | Wrong password refused; viewer reads only; engineer edits but cannot approve or manage users; sign-ins are audited |
| Password reset | Refused unless started in reset mode; only administrators; minimum length; one reset per start; old password stops working, new one works; audit row written; other users unchanged |
| Wells | Unique Well IDs (also enforced by the database), duplicate names refused, stale copy refused, duplicate well copies equipment, archive hides and locks, search, history |
| Product import | Sheet, header row and column detection; mandatory, duplicate and invalid rows counted; a cell correction makes a row valid; existing product updated; error report workbook; undo restores the old price and removes added products; "all or nothing" refuses a file with errors; .xls refused with a message |
| Templates | Every module's template is generated with all its columns (the UI test also re-imports each one) |
| Acceptance workflow | All 12 steps, overlapping sections refused, approved revision refused for editing, pit and pump input checks, 10-shaker limit in code and in the database trigger, screen count 0 to 12, validation, approval, completion message, a later change sends the module back to Validation Required, data intact after closing and reopening the file |
| Approval refusal and N/A | Approval refused while mandatory checks fail; only OBM and survey may be marked not applicable, and only with a reason; OBM marked not applicable counts as complete |

**Document import (test/documents.test.js)**, with PDFs and workbooks made by the test (no real programme is
stored in the repository):

| Test | Checks |
|---|---|
| PDDP PDF | Multi-line headers, casing table with weights and grades, hole sizes inferred from the casing OD with a remark, wrapped formation names and mud types, a table continued on page 2 |
| PDDP PDF import | The wizard path creates a draft with no rejected rows; **Extract from PDDP** then uses the document's formation table |
| Mud programme PDF | Two interval headings with their property tables; ranges, gels and N/C read correctly; imported with no rejected rows |
| PDDP workbook | A sheet laid out like a printed programme is read the same way, and formations import from it |
| Refusals | Scanned PDF, inventory from PDF, a PDF with no mud programme tables; `importSpecsList` reports PDF for PDDP, mud programme and formations only |

The readers were also run on nine real programmes supplied for the project (five PDDP PDFs, two PDDP workbooks, one
mud programme PDF and one scanned PDDP). These files are not stored in the repository. Every text PDDP and both
workbooks imported with no rejected rows (3 to 7 sections, 9 to 40 formations); the mud programme gave 7 intervals and
26 formation tops; the scanned PDF was refused with the message.

**Screens (test/ui/workflow.js)**, in a real browser against a new database:

1. First administrator created; signed in.
2. New well created through the form; Well ID `WL-<year>-0001` assigned; configuration dashboard opens.
3. Master inventory, OBM, PDDP, mud programme, survey and formations imported through the import wizard from their
   templates, with no rejected rows; OBM revisions approved and selected; the four revisioned datasets approved.
4. Pit entered through the form: 20 × 8 × 8 ft rectangular pit shows 227.98 bbl calculated capacity.
5. Pump entered: 6.5 in × 12 in triplex shows 0.1231 bbl/stk.
6. Shaker with 3 screens and a centrifuge entered.
7. Validation shows all mandatory checks passing; approval shows **WELL SETUP COMPLETED SUCCESSFULLY**;
   **PROCEED TO DAILY MUD REPORTING** opens the daily reports.
8. Configuration dashboard shows all 12 modules Approved (dark theme).
9. After closing and reopening the database the well is still Approved at 100 %.

A separate check opened a copy of the version 1 database in the browser: the backup file was written, the legacy
well appears in Well Master as Legacy with Well ID `WL-2026-0001`, and the existing dashboard, report list and report
editor work with the original units.

## Found and fixed during testing

- Shaker form: typing the number of screens and moving to the first screen rebuilt the rows and could put the typed
  value in the wrong box; rows are now added and removed in place, and the number of screens is limited to 0–12 on
  screen and in the database code.
- Template example for the mud programme used "N/C" for API fluid loss, which was rejected; "N/C", "N/A" and dashes
  now read as "no limit" with a warning.
- Depth messages (gaps, overlaps, survey stations) were always in metres; they now use the well's depth unit.
- Wide dialogs and tables overflowed the window; dialogs now stay inside the window and wide tables scroll.

## Not covered by automatic tests

- The Electron window itself (the tests use the same window code in Chromium through a small HTTP bridge that applies
  the same permission map). The Windows build should be opened once by hand after installing.
- Old `.xls` files are refused with a message rather than read.
- Scanned PDFs are refused; there is no text recognition (OCR).
- Programme layouts that differ a lot from the ones tested may be read partly; the draft must be checked before
  approval, as for any import.
