'use strict';
// RECAP → End of Well recap and Section recap: the well summed up from its daily reports, per interval, as an Excel
// workbook in the End of Well recap layout. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { buildDmrWell, BBL, PPG, FT } = require('./dmr-fixture');
const { sizeIn } = require('../src/stage2/eowrecap');

const near = (a, b, tol = 1e-6) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function twoSections() {
  const w = await buildDmrWell();
  const { db, wellId, bar, lime, A1 } = w;
  // A second interval with one report: 20 barite, engineering and a service charged to it, LCM used, downhole losses.
  const s6 = db.addHoleSection(wellId, { name: '6-1/8"', mud_system: 'OBM 90/10', casing_size: '4-1/2"' });
  const lcm = db.saveProductMaster({ code: 'SYN-LCM', name: 'Syn Mica Fine', category: 'LCM', unit: 'sack', sg: 2.1, packaging: '25 kg sack', unit_price: 3.5 });
  db.setWellProducts(wellId, [bar, w.emu, lime, lcm]);
  const r3 = db.saveReport({ well_id: wellId, report_no: 3, report_date: '2027-03-05', section_id: s6, mud_type: 'OBM' });
  db.saveReportS2(r3, { md_m: 2000, tvd_m: 1980, inc_deg: 30, azi_deg: 150, activity: 'Drilling 6-1/8" hole', drilling_hours: 10,
    time: [{ hours: 10, category: 'Drilling', description: 'Drilled' }, { hours: 14, category: 'Tripping', description: 'POOH' }] });
  db.saveReportInventory(r3, [
    { tx_type: 'receipt', sub_type: 'Purchase', product_id: lcm, qty: 40 },
    { tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 20, pit_id: A1 },
    { tx_type: 'consumption', sub_type: 'Treatment', product_id: lcm, qty: 12, pit_id: A1 },
  ]);
  db.saveReportFluids(r3, { tx: [{ tx_type: 'loss', sub_type: 'Formation (downhole)', from_loc: 'hole', volume_m3: 25 * BBL }] });
  db.saveDmr(r3, { comments: 'Pumped LCM pill, losses cured.', engineering: [{ description: 'Mud Supervisor-1', qty: 1, rate: 180 }], services: [{ description: 'Crane', qty: 2, rate: 50 }] });
  db.saveDmr(w.r1, { engineering: [{ description: 'Mud Supervisor-1', qty: 1, rate: 180 }, { description: 'Mud Supervisor-2', qty: 1, rate: 174.2 }] });
  return { ...w, s6, lcm, r3 };
}

test('hole size of a section label in inches', () => {
  assert.equal(sizeIn('16" hole'), 16); assert.equal(sizeIn('12-1/4" hole, Production Casing'), 12.25);
  assert.equal(sizeIn('8 1/2'), 8.5); assert.equal(sizeIn('12.25"'), 12.25); assert.equal(sizeIn('Completion'), null);
});

test('End of Well recap: per interval depths, days, mud properties, volumes, products, fluids and engineering from the reports', async () => {
  const { db, wellId, sec, s6, bar, lime, lcm } = await twoSections();
  const d = db.endOfWellRecapData(wellId);
  assert.equal(d.kind, 'well');
  assert.deepEqual(d.sections.map((s) => s.label), ['8-1/2"', '6-1/8"']);
  const [a, b] = d.sections;
  assert.equal(a.id, sec); assert.equal(b.id, s6);
  assert.equal(a.start_date, '2027-03-01'); assert.equal(a.end_date, '2027-03-02'); assert.equal(a.days, 2);
  assert.equal(b.days, 1); assert.equal(d.days, 5, 'first to last report of the well');
  near(a.to_m, 1800); near(a.from_m, 0); near(b.from_m, 1800, 1e-9); near(b.to_m, 2000); near(b.footage_m, 200);
  assert.equal(d.td_date, '2027-03-05'); near(d.md_m, 2000);
  // Mud properties: mud weight min / max / average of the four checks (11.0, 11.05, 11.2, 11.25 ppg).
  const mw = a.props.find((p) => p.key === 'mw');
  near(mw.min, 11, 1e-9); near(mw.max, 11.2 + 6 / PPG, 1e-9); near(mw.avg, (11 + 11 + 6 / PPG + 11.2 + 11.2 + 6 / PPG) / 4, 1e-9);
  near(d.max_mw_ppg, 11.2 + 6 / PPG, 1e-9);
  // Volumes of 14.0: losses by type, whole mud received, sent out.
  const L = (s, k) => s.vol.losses.find((l) => l.key === k).m3;
  near(L(a, 'Shakers / hydroclones'), 6 * BBL); near(L(a, 'Formation (downhole)'), 8 * BBL); near(L(a, 'Cuttings retention'), 3 * BBL);
  near(a.vol.whole_mud_m3, 140 * BBL); near(a.vol.sent_out_m3, 3 * BBL); near(L(b, 'Formation (downhole)'), 25 * BBL);
  near(a.vol.consumed_m3, (6 + 8 + 1 + 2 + 3 + 2 + 1.5 + 1) * BBL);
  // Products of each interval (the price kept with each line).
  const P = (s, id) => s.products.find((p) => p.product_id === id);
  assert.equal(P(a, bar).qty, 160); near(P(a, bar).cost, 160 * 12.5); assert.equal(P(a, lime).qty, 15);
  assert.equal(P(b, bar).qty, 20); assert.equal(P(b, lcm).qty, 12); near(P(b, lcm).cost, 42);
  // Whole mud received with its price, the backload as a credit; engineering and services by the section charged.
  near(a.fluids_in[0].m3, 140 * BBL); near(a.cost.fluid, 140 * 50, 1e-6); assert.equal(a.fluids_out.length, 0, 'a backload without a fluid has no price');
  near(a.cost.engineering, 180 + 174.2); near(b.cost.engineering, 180 + 100);
  near(d.totals.total, a.cost.total + b.cost.total);
  // Time distribution and drilling hours.
  assert.deepEqual(b.time, [{ category: 'Drilling', hours: 10 }, { category: 'Tripping', hours: 14 }]);
  near(b.drilling_hours, 10); near(b.rop, 200 / FT / 10, 1e-9);
  // Product summary: every product by interval.
  const pb = d.products.find((p) => p.product_id === bar);
  assert.deepEqual(pb.by, { [String(sec)]: 160, [String(s6)]: 20 }); assert.equal(pb.qty, 180);
  // LCM summary: the days with downhole losses or LCM used.
  assert.deepEqual(d.lcm.map((l) => l.date), ['2027-03-01', '2027-03-05']);
  assert.match(d.lcm[1].products, /12 sack Syn Mica Fine/); near(d.lcm[1].downhole_m3, 25 * BBL);
  assert.deepEqual(d.engineers.map((e) => e.name), ['Syn Engineer One', 'Syn Engineer Two']);
});

test('Section recap: the same layout for one hole section only', async () => {
  const { db, wellId, s6, bar } = await twoSections();
  const d = db.endOfWellRecapData(wellId, { sectionId: s6 });
  assert.equal(d.kind, 'section'); assert.equal(d.sections.length, 1); assert.equal(d.section.id, s6);
  assert.equal(d.products.find((p) => p.product_id === bar).qty, 20);
  assert.deepEqual(d.lcm.map((l) => l.date), ['2027-03-05']);
  assert.equal(d.start_date, '2027-03-05'); assert.equal(d.days, 1);
  assert.throws(() => db.endOfWellRecapData(wellId, { sectionId: 9999 }), /section not found/i);
});

test('the workbook: cover, well details, costs, products, LCM, one sheet per interval and the main list', async () => {
  const { db, wellId, s6 } = await twoSections();
  const cover = { objectives: 'Develop the synthetic reservoir.', prepared: { title: 'Coordinator', name: 'Syn Person', contact: 'syn@example.com' } };
  const out = await db.generateEndOfWellRecap(wellId, { cover });
  assert.match(out.filename, /^End of Well Recap - SYN-DMR-1 - Rig D\.xlsx$/);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(out.bytes));
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Cover Page', 'Well Details', 'Well Costs Summary', 'Product Summary', 'LCM Summary', '8.5" Int-1', '6.125" Int-2', 'Main List']);
  const cv = wb.getWorksheet('Cover Page');
  const texts = []; cv.eachRow((r) => r.eachCell((c) => texts.push(String(c.value))));
  assert.ok(texts.includes('END OF WELL RECAP')); assert.ok(texts.includes('Develop the synthetic reservoir.')); assert.ok(texts.includes('Syn Person'));
  const wd = wb.getWorksheet('Well Details');
  assert.equal(wd.getCell('B2').fill.fgColor.argb, 'FF00B050', 'green header bars');
  const int2 = wb.getWorksheet('6.125" Int-2'); const t2 = []; int2.eachRow((r) => r.eachCell((c) => t2.push(String(c.value))));
  assert.ok(t2.includes('Syn Mica Fine')); assert.ok(t2.some((x) => /Pumped LCM pill/.test(x)));
  // Section recap and its preview.
  const sec = await db.generateEndOfWellRecap(wellId, { sectionId: s6 });
  assert.match(sec.filename, /^Section Recap 6.125 in - SYN-DMR-1/);
  const pv = await db.previewEndOfWellRecap(wellId, { sectionId: s6 });
  assert.deepEqual(pv.pages.map((p) => p.name), ['Cover Page', 'Well Details', 'Well Costs Summary', 'Product Summary', 'LCM Summary', '6.125" Int-2', 'Main List'], 'the interval keeps its number in the well');
  assert.ok(pv.pages.every((p) => typeof p.html === 'string' && p.html.length > 100), pv.pages.map((p) => `${p.name}: ${String(p.html).slice(0, 80)}`).join(' | '));
});
