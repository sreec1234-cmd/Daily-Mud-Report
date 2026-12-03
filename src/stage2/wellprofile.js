'use strict';
// 3.1 Well profile and the fluids in the well that are not mud.
// - Fluids other than mud placed over a depth interval of the hole (a cement plug, a spacer, a pill, brine…): kept
//   with the report (report_well_fluids) and carried to the next report like the casing. Their volume (hole capacity
//   − pipe displacement over the interval, services/holevolume.js) is taken off the mud in the hole in 14.0.
// - 2.0 Cased hole: a casing string can be cemented, with its top of cement and the hole size it was run in; the
//   cement behind it (annulus to the open hole or to the casing outside it) is shown in 14.0 as fluid in the well.
// - 14.0: product concentrations of the whole mud received, typed on the receipt (report_fluid_tx.conc_json, kg/m3);
//   without them the concentrations of the fluid master formulation are used (15.0 Product concentration).
const { num, str, isBlank } = require('../stage1/core');

const V18_SQL = `
ALTER TABLE report_casing ADD COLUMN cemented INTEGER NOT NULL DEFAULT 0;
ALTER TABLE report_casing ADD COLUMN toc_md_m REAL;
ALTER TABLE report_casing ADD COLUMN hole_mm REAL;
ALTER TABLE report_fluid_tx ADD COLUMN conc_json TEXT;
CREATE TABLE report_well_fluids (
  id          INTEGER PRIMARY KEY,
  report_id   INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,
  fluid       TEXT NOT NULL,
  top_md_m    REAL,
  bottom_md_m REAL,
  remarks     TEXT
);
CREATE INDEX idx_wellfluids_report ON report_well_fluids(report_id);
`;
// Offered in the list; any other name can be typed.
const OTHER_FLUIDS = ['Cement plug', 'Cement', 'Spacer', 'Hi-vis pill', 'LCM pill', 'Weighted pill', 'Brine', 'Water', 'Completion fluid', 'Packer fluid'];
const SECTION = 'wp';

// A fluid interval line as stored.
const cleanWellFluid = (f) => ({ fluid: str(f.fluid), top_md_m: num(f.top_md_m), bottom_md_m: num(f.bottom_md_m), remarks: str(f.remarks) });

// Checks of the fluid intervals against the report MD (3.1 Well profile).
function checkWellFluids(list, md) {
  const errors = []; const warnings = [];
  const rows = (list || []).map(cleanWellFluid);
  rows.forEach((f, i) => {
    const n = `Fluid ${i + 1}${f.fluid ? ` (${f.fluid})` : ''}`;
    if (isBlank(f.fluid)) errors.push({ section: SECTION, message: `Fluid ${i + 1}: name the fluid (for example Cement plug).` });
    if (f.top_md_m === null || f.bottom_md_m === null) { errors.push({ section: SECTION, message: `${n}: enter the top and bottom depth.` }); return; }
    if (f.top_md_m < 0) errors.push({ section: SECTION, message: `${n}: the top cannot be above surface.` });
    if (f.bottom_md_m <= f.top_md_m) errors.push({ section: SECTION, message: `${n}: the bottom must be deeper than the top.` });
    if (md !== null && md !== undefined && f.bottom_md_m > md + 0.01) warnings.push({ section: SECTION, message: `${n}: the bottom is below the report MD; only the part in the hole is counted.` });
  });
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i]; const b = rows[j];
      if ([a.top_md_m, a.bottom_md_m, b.top_md_m, b.bottom_md_m].some((x) => x === null)) continue;
      if (a.top_md_m < b.bottom_md_m - 1e-6 && b.top_md_m < a.bottom_md_m - 1e-6) errors.push({ section: SECTION, message: `Fluids ${i + 1} and ${j + 1} overlap: one depth interval holds one fluid.` });
    }
  }
  return { errors, warnings };
}

// Product concentrations typed on a receipt: [{ product_id, kgm3 }], products once, concentrations ≥ 0.
function cleanConc(c) {
  let list = c;
  if (typeof c === 'string') { try { list = JSON.parse(c); } catch (e) { list = null; } }
  if (!Array.isArray(list)) return null;
  const out = []; const seen = new Set();
  for (const x of list) {
    const pid = num(x && x.product_id); const k = num(x && x.kgm3);
    if (!pid || k === null || k < 0 || seen.has(pid)) continue;
    seen.add(pid); out.push({ product_id: pid, kgm3: k });
  }
  return out;
}

module.exports = { V18_SQL, OTHER_FLUIDS, SECTION, cleanWellFluid, checkWellFluids, cleanConc };
