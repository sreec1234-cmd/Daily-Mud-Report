'use strict';
// A full synthetic well for the GENERATE DMR tests: two reports in one hole section with casing, open hole, BHA, bit,
// mud checks, pumps, solids control, product and fluid inventory. Synthetic look-alike data only.
const { MudDatabase } = require('../src/db');

const IN = 25.4; const FT = 0.3048; const BBL = 0.158987294928; const PPG = 119.826427; const PSI = 6.894757293; const GAL = 0.003785411784;
const LB100 = 0.4788026;

async function buildDmrWell({ fluid = 'OBM' } = {}) {
  const db = await MudDatabase.open(null);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  const wellId = db.saveWellMaster({ name: 'SYN-DMR-1', well_number: '1', rig_name: 'Rig D', client_name: 'Syn Operator', contractor_name: 'Syn Drilling', field: 'Field D', location: 'Area D', country: 'X', contract_ref: 'PRJ-77', well_type: 'Development', environment: 'Onshore', planned_spud_date: '2027-01-01', planned_td_m: 3000, status: 'Planned', engineer_name: 'Eng' });
  const bar = db.saveProductMaster({ code: 'SYN-BAR', name: 'Barite', category: 'Weighting agent', unit: 'sack', sg: 4.2, packaging: '100 lb sack', unit_price: 12.5 });
  const emu = db.saveProductMaster({ code: 'SYN-EMU', name: 'Emulsifier', category: 'Emulsifier', unit: 'drum', sg: 0.94, packaging: '55 gal drum', unit_price: 640 });
  const lime = db.saveProductMaster({ code: 'SYN-LIME', name: 'Lime', category: 'Alkalinity', unit: 'sack', sg: 2.2, packaging: '25 kg sack', unit_price: 4 });
  db.setWellProducts(wellId, [bar, emu, lime]);
  const A1 = db.savePit(wellId, { pit_code: 'P1', name: 'Active 1', pit_type: 'Active', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 20 });
  const S1 = db.savePit(wellId, { pit_code: 'P2', name: 'Suction 1', pit_type: 'Suction', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 15 });
  const R1 = db.savePit(wellId, { pit_code: 'P3', name: 'Reserve 1', pit_type: 'Reserve', shape: 'Rectangular', length_m: 6, width_m: 2.5, height_m: 2.4, initial_volume_m3: 25 });
  const sec = db.addHoleSection(wellId, { name: '8-1/2"', mud_system: fluid === 'WBM' ? 'KCl polymer' : 'OBM 80/20' });
  const f = db.saveObmFormulation({ formulation_code: 'SYN-OBM-11', name: 'OBM MW-11.0', owr: '80/20', mud_weight_kgm3: 11 * PPG, fluid_class: 'Whole Mud', unit_size: '1 /bbl', unit_price: 50,
    components: [{ product_name: 'Barite', concentration_kgm3: 200 }] });
  db.addWellFormulations(wellId, [f.revision_id], { approve: true });
  const eng1 = db.saveEngineer({ employee_id: 'E-1', full_name: 'Syn Engineer One', position: 'Mud Supervisor', email: 'one@example.com', phone: '+000 111' });
  const eng2 = db.saveEngineer({ employee_id: 'E-2', full_name: 'Syn Engineer Two', position: 'Mud Engineer', email: 'two@example.com', phone: '+000 222' });
  const pump = db.savePump(wellId, { pump_code: 'MP-01', name: 'Pump 1', pump_type: 'Triplex', liner_id_mm: 6.5 * IN, stroke_length_mm: 12 * IN, vol_efficiency: 96, mech_efficiency: 90, max_spm: 120, max_pressure_kpa: 5000 * PSI });
  const pump2 = db.savePump(wellId, { pump_code: 'MP-02', name: 'Pump 2', pump_type: 'Triplex', liner_id_mm: 6 * IN, stroke_length_mm: 12 * IN, vol_efficiency: 95, mech_efficiency: 90, max_spm: 120, max_pressure_kpa: 5000 * PSI });
  const sh1 = db.saveShaker(wellId, { shaker_code: 'SHK-1', name: 'Shaker 1', number_of_screens: 4, rated_capacity_m3min: 500 * GAL, screens: [{ mesh: '120' }, { mesh: '120' }, { mesh: '140' }, { mesh: '140' }] });
  const cf = db.saveSolidsEquipment(wellId, { category: 'Centrifuge', name: 'HS centrifuge' });
  const bhaId = db.saveBha({ well_id: wellId, name: 'BHA 1', hole_size_mm: 8.5 * IN, components: [
    { description: '8 1/2" PDC bit', od_mm: 8.5 * IN, length_m: 0.3 },
    { description: '6 1/2" drill collar', od_mm: 6.5 * IN, id_mm: 2.8125 * IN, length_m: 9.4, quantity: 9 },
    { description: '5" HWDP', od_mm: 5 * IN, id_mm: 3 * IN, length_m: 9.3, quantity: 15 },
    { description: '5" drill pipe', od_mm: 127, id_mm: 108.6, length_m: 9.45, fill_to_surface: true },
  ] });

  const geo = (md) => ({ md_m: md, tvd_m: md - 10, inc_deg: 12.5, azi_deg: 145.25, bit_depth_m: md, bha_id: bhaId, interval_id: null, formation: 'SYN FORMATION',
    operator_rep: 'Op Rep', contractor_rep: 'DC Rep', activity: 'Drilling', engineer1_id: eng1, engineer2_id: eng2,
    rpm_min: 100, rpm_max: 140, rop_min_mh: 10, rop_max_mh: 20, wob_min_kn: 40, wob_max_kn: 80, drilling_hours: 18, pu_weight_kn: 600, so_weight_kn: 500, rot_weight_kn: 550, torque_on_knm: 20, torque_off_knm: 14,
    casing: [{ description: '13-3/8"', od_mm: 13.375 * IN, id_mm: 12.415 * IN, top_md_m: 0, shoe_md_m: 600, cemented: true, hole_mm: 17.5 * IN },
      { description: '9-5/8"', od_mm: 9.625 * IN, id_mm: 8.681 * IN, top_md_m: 0, shoe_md_m: 1450, cemented: true, toc_md_m: 900, hole_mm: 12.25 * IN }],
    openhole: { hole_size_mm: 8.5 * IN, start_md_m: 1450, end_md_m: md, washout_pct: 5 },
    bit: { bit_no: '3', bit_type: 'PDC', manufacturer: 'SynBit', size_mm: 8.5 * IN, nozzles: [{ count: 5, size_32nd: 12 }, { count: 1, size_32nd: 14 }] },
    time: [{ hours: 18, category: 'Drilling', description: 'Drilled 8-1/2" hole' }, { hours: 6, category: 'Circulating', description: 'Circulated bottoms up' }] });

  const mudChecks = (mw) => fluid === 'WBM'
    ? [{ time: '06:00', source: 'Suction pit', depth: 1700, flowline_temp: 50, mw: mw, fv: 48, rheo_temp: 49, r600: 52, r300: 34, r200: 27, r100: 19, r6: 6, r3: 5,
      gel10s: 5 * LB100, gel10m: 9 * LB100, gel30m: 12 * LB100, api_fl: 4.8, api_cake: 0.8, hthp_fl: 12, hthp_temp: 121, hthp_cake: 1.6, oil: 0, water: 88, sand: 0.25,
      ph: 9.8, pm: 0.6, pf: 0.3, mf: 0.9, cl: 32000, ca: 200, hardness: 400, mbt: 15, kcl: 5 },
    { time: '18:00', source: 'Flowline', depth: 1750, mw: mw + 6, fv: 50, r600: 54, r300: 35, r200: 28, r100: 20, r6: 6, r3: 5, gel10s: 5 * LB100, gel10m: 10 * LB100, api_fl: 4.6, ph: 9.7, cl: 32500, oil: 0, water: 87 }]
    : [{ time: '06:00', source: 'Suction pit', depth: 1700, flowline_temp: 55, mw: mw, fv: 55, rheo_temp: 65.6, r600: 60, r300: 36, r200: 28, r100: 20, r6: 8, r3: 7,
      gel10s: 8 * LB100, gel10m: 15 * LB100, gel30m: 19 * LB100, hthp_fl: 3.2, hthp_temp: 148.9, hthp_cake: 0.8, oil: 64, water: 16, pom: 2.2, es: 650, cl: 38000 },
    { time: '18:00', source: 'Flowline', depth: 1750, mw: mw + 6, fv: 56, r600: 62, r300: 37, r200: 29, r100: 21, r6: 8, r3: 7, gel10s: 8 * LB100, gel10m: 16 * LB100,
      hthp_fl: 3.4, hthp_temp: 148.9, oil: 63, water: 16, pom: 2.4, es: 640, cl: 39000 }];

  const r1 = db.saveReport({ well_id: wellId, report_no: 1, report_date: '2027-03-01', section_id: sec, mud_type: fluid });
  db.saveReportS2(r1, geo(1700));
  db.saveReportMud(r1, { fluid_type: fluid, salt_type: fluid === 'WBM' ? 'NaCl' : 'CaCl2', base_sg: 0.81, lgs_sg: 2.6, hgs_sg: 4.2, checks: mudChecks(11 * PPG),
    extra: [{ name: 'Fine LCM', unit: 'lb/bbl', values: [5, 6] }] });
  db.saveReportPumps(r1, [{ pump_id: pump, spm: 100 }, { pump_id: pump2, spm: 80 }]);
  const sol = db.getReportSolids(r1, { fromConfig: true });
  db.saveReportSolids(r1, { ...sol, shakers: sol.shakers.map((s) => ({ ...s, hours: 24 })), equipment: sol.equipment.map((e) => ({ ...e, hours: 12, uf_kgm3: 1900, of_kgm3: 1250 })) });
  db.saveReportInventory(r1, [
    { tx_type: 'receipt', sub_type: 'Purchase', product_id: bar, qty: 400 }, { tx_type: 'receipt', sub_type: 'Purchase', product_id: emu, qty: 10 }, { tx_type: 'receipt', sub_type: 'Purchase', product_id: lime, qty: 60 },
    { tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 100, pit_id: A1 },
    { tx_type: 'consumption', sub_type: 'Treatment', product_id: emu, qty: 2, pit_id: A1 },
    { tx_type: 'consumption', sub_type: 'Fresh mix', product_id: lime, qty: 10, pit_id: R1 },
  ]);
  db.saveReportFluids(r1, { tx: [
    { tx_type: 'receipt', sub_type: 'Whole mud from mud plant', fluid_id: f.revision_id, to_loc: String(R1), volume_m3: 100 * BBL, reference: 'DN-1' },
    { tx_type: 'receipt', sub_type: 'Base fluid', to_loc: String(A1), volume_m3: 10 * BBL },
    { tx_type: 'receipt', sub_type: 'Water', to_loc: String(S1), volume_m3: 5 * BBL },
    { tx_type: 'transfer', from_loc: String(R1), to_loc: String(A1), volume_m3: 30 * BBL },
    { tx_type: 'transfer', from_loc: String(S1), to_loc: String(R1), volume_m3: 4 * BBL },
    { tx_type: 'loss', sub_type: 'Shakers / hydroclones', from_loc: String(A1), volume_m3: 6 * BBL },
    { tx_type: 'loss', sub_type: 'Formation (downhole)', from_loc: 'hole', volume_m3: 8 * BBL },
    { tx_type: 'loss', sub_type: 'Evaporation', from_loc: String(S1), volume_m3: 1 * BBL },
    { tx_type: 'loss', sub_type: 'Dumped', from_loc: String(R1), volume_m3: 2 * BBL },
    { tx_type: 'transfer_out', sub_type: 'Backload to mud plant', from_loc: String(A1), volume_m3: 3 * BBL },
  ] });
  db.saveReportHydraulics(r1, { check_no: 1, motor_kpa: 300 * PSI, tools_kpa: 100 * PSI, cuttings_kgm3: null });

  const r2 = db.saveReport({ well_id: wellId, report_no: 2, report_date: '2027-03-02', section_id: sec, mud_type: fluid });
  db.saveReportS2(r2, geo(1800));
  db.saveReportMud(r2, { fluid_type: fluid, salt_type: fluid === 'WBM' ? 'NaCl' : 'CaCl2', base_sg: 0.81, lgs_sg: 2.6, hgs_sg: 4.2, checks: mudChecks(11.2 * PPG),
    extra: [{ name: 'Fine LCM', unit: 'lb/bbl', values: [4, 5] }, { name: 'Water activity', unit: 'Aw', values: [0.7, 0.71] }] });
  db.saveReportPumps(r2, [{ pump_id: pump, spm: 110 }, { pump_id: pump2, spm: 90 }]);
  const sol2 = db.getReportSolids(r2, { fromConfig: true });
  db.saveReportSolids(r2, { ...sol2, shakers: sol2.shakers.map((s) => ({ ...s, hours: 20 })), equipment: sol2.equipment.map((e) => ({ ...e, hours: 10, uf_kgm3: 1920, of_kgm3: 1260 })) });
  db.saveReportInventory(r2, [
    { tx_type: 'consumption', sub_type: 'Treatment', product_id: bar, qty: 60, pit_id: A1 },
    { tx_type: 'consumption', sub_type: 'Treatment', product_id: lime, qty: 5, pit_id: S1 },
    { tx_type: 'transfer_out', sub_type: 'Warehouse', product_id: emu, qty: 1 },
  ]);
  db.saveReportFluids(r2, { tx: [
    { tx_type: 'receipt', sub_type: 'Whole mud from mud plant', fluid_id: f.revision_id, to_loc: String(A1), volume_m3: 40 * BBL, reference: 'DN-2' },
    { tx_type: 'transfer', from_loc: String(A1), to_loc: String(R1), volume_m3: 5 * BBL },
    { tx_type: 'loss', sub_type: 'Cuttings retention', from_loc: String(A1), volume_m3: 3 * BBL },
    { tx_type: 'loss', sub_type: 'Tripping', from_loc: String(S1), volume_m3: 2 * BBL },
    { tx_type: 'loss', sub_type: 'Centrifuge', from_loc: String(S1), volume_m3: 1.5 * BBL },
    { tx_type: 'loss', sub_type: 'Pit cleaning', from_loc: String(R1), volume_m3: 1 * BBL },
  ] });
  db.saveReportHydraulics(r2, { check_no: 2, motor_kpa: 300 * PSI, tools_kpa: 100 * PSI, cuttings_kgm3: null });
  return { db, wellId, r1, r2, sec, bar, emu, lime, A1, S1, R1, eng1, eng2, bhaId, formulation: f.revision_id };
}

module.exports = { buildDmrWell, IN, FT, BBL, PPG, PSI, GAL, LB100 };
