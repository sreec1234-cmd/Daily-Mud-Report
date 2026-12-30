'use strict';
// Build 96: the well profile schematic of 1.0 Well information, with and without the BHA. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Units = require('../src/services/units');
const BHA = require('../src/services/bha');

const uu = (q) => ({ depth: 'ft', length: 'in', hole_size: 'in' }[q] || Units.QUANTITIES[q].canonical);
const box = { window: {}, Units, BHA, uu, ul: (q) => Units.label(uu(q)), esc: (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
  dv: (v, q, d) => (v === null || v === undefined ? '' : Units.format(v, q, uu(q), d)), wpFluidColor: () => '#8e8e8e' };
vm.createContext(box);
for (const f of ['schematic.js', 'views-wellschematic.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../renderer/well', f), 'utf8'), box);
Object.assign(box, box.window);
const FT = 0.3048; const IN = 25.4;
const comps = [['Bit', '12-1/4" bit', 12.25, 1], ['Stabilizer', '12" stabilizer (8" body)', 8, 6], ['Drill collar', '8" <DC>', 8, 180], ['Drill pipe', '5" DP', 5, 0]]
  .map(([component_type, description, od, l]) => ({ component_type, description, od_mm: od * IN, id_mm: 3 * IN, length_m: l * FT, fill_to_surface: component_type === 'Drill pipe' ? 1 : 0 }));
const base = { well: 'Test-1', sub: 'Daily report #1', md_m: 5000 * FT, tvd_m: 5000 * FT, openhole: { hole_size_mm: 12.25 * IN }, holeSizes: [], fluids: [], formations: [{ name: 'Alpha', top_md_m: 0, base_md_m: 3000 * FT }, { name: 'Beta', top_md_m: 3000 * FT, base_md_m: 9000 * FT }],
  casing: [{ description: '13-3/8"', od_mm: 13.375 * IN, id_mm: 12.415 * IN, top_md_m: 0, shoe_md_m: 2000 * FT, cemented: true, hole_mm: 17.5 * IN }] };
const draw = (o) => box.wellSchematicSvg({ ...base, ...o });
const sane = (s) => { assert.doesNotMatch(s.svg, /NaN|undefined|Infinity|null/); assert.doesNotMatch(s.svg, /(width|height)="-/); };

test('without the BHA: casing, open hole and formations, no drill string', () => {
  const s = draw({});
  sane(s);
  for (const x of ['13-3/8&quot; casing shoe', '2,000 ft', 'Cemented to surface', 'open hole', 'Alpha', 'Beta', 'Current depth 5,000 ft']) assert.ok(s.svg.includes(x), x);
  assert.doesNotMatch(s.svg, /Bottom hole assembly|with BHA/);
});

test('with the BHA: every component of the string is listed at its depth', () => {
  const s = draw({ string: { ...BHA.stringDepths(comps, 5000 * FT), bha_name: 'BHA 1' } });
  sane(s);
  for (const x of ['with BHA', 'Bottom hole assembly: BHA 1', '1. 12-1/4&quot; bit', '4. 5&quot; DP', '4,999 to 5,000', '0 to 4,813', '&lt;DC>']) assert.ok(s.svg.includes(x), x);
});

test('bit off bottom: its depth is labelled', () => {
  const s = draw({ string: BHA.stringDepths(comps, 1000 * FT) });
  sane(s); assert.match(s.svg, />Bit<\/text>/);
});

test('liner, top of cement, fluid interval and a long BHA', () => {
  const liner = { description: '9-5/8"', od_mm: 9.625 * IN, id_mm: 8.8 * IN, top_md_m: 1800 * FT, shoe_md_m: 4500 * FT, liner: 1, cemented: true, toc_md_m: 2500 * FT };
  const long = [comps[0], ...Array.from({ length: 28 }, () => ({ ...comps[2], length_m: 9 })), comps[3]];
  const s = draw({ casing: [...base.casing, liner], openhole: { hole_size_mm: 8.5 * IN }, fluids: [{ fluid: 'Cement plug', top_md_m: 4000 * FT, bottom_md_m: 5000 * FT }], string: BHA.stringDepths(long, 5000 * FT) });
  sane(s);
  for (const x of ['liner shoe', 'Top of liner 1,800 ft', 'Top of cement 2,500 ft', 'Cement plug']) assert.ok(s.svg.includes(x), x);
  assert.ok(s.height > draw({}).height, 'the sheet grows with the BHA');
});

test('no depth: nothing to draw; missing sizes do not break the drawing', () => {
  assert.equal(draw({ md_m: null, casing: [] }), null);
  sane(draw({ casing: [], openhole: {}, formations: [], tvd_m: null }));
  sane(draw({ md_m: null }));
});
