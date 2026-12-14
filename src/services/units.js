'use strict';
// Central unit conversion service.
// Every engineering value is stored in ONE canonical unit per quantity (SI-based).
// Conversion happens only at the edges: on import/entry (toCanonical) and on display (fromCanonical).
// Factors: value_in_canonical = value_in_unit * factor (+ offset for temperature).
// This file is plain JS with no Node or DOM dependency, so the window can load the same file.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Units = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  const BBL = 0.158987294928; // m3
  const GAL = 0.003785411784; // m3 (US gallon)
  const FT = 0.3048;
  const IN = 0.0254;

  const QUANTITIES = {
    depth:       { label: 'Depth', canonical: 'm', units: { m: 1, ft: FT } },
    length:      { label: 'Length (pipe, liner, nozzle)', canonical: 'mm', units: { mm: 1, in: 25.4, cm: 10 } },
    dimension:   { label: 'Dimension (pits, tanks)', canonical: 'm', units: { m: 1, ft: FT, in: IN, mm: 0.001 } },
    hole_size:   { label: 'Hole / casing size', canonical: 'mm', units: { in: 25.4, mm: 1 } },
    mud_weight:  { label: 'Mud weight', canonical: 'kg/m3', units: { ppg: 119.826427, pcf: 16.0184634, sg: 1000, 'kg/m3': 1, 'g/cc': 1000 } },
    density:     { label: 'Density', canonical: 'kg/m3', units: { sg: 1000, 'kg/m3': 1, 'g/cc': 1000, ppg: 119.826427, pcf: 16.0184634 } },
    flow_rate:   { label: 'Flow rate', canonical: 'm3/min', units: { gpm: GAL, 'bbl/min': BBL, 'm3/hr': 1 / 60, 'm3/min': 1, 'L/min': 0.001 } },
    pressure:    { label: 'Pressure', canonical: 'kPa', units: { psi: 6.894757293, kPa: 1, bar: 100, MPa: 1000 } },
    temperature: { label: 'Temperature', canonical: 'degC', units: { degF: null, degC: 1 } },
    volume:      { label: 'Volume', canonical: 'm3', units: { bbl: BBL, m3: 1, gal: GAL, L: 0.001 } },
    viscosity:   { label: 'Viscosity', canonical: 'mPa.s', units: { cP: 1, 'mPa.s': 1 } },
    stress:      { label: 'Yield point / gels', canonical: 'Pa', units: { 'lb/100ft2': 0.4788026, Pa: 1 } },
    fluid_loss:  { label: 'Fluid loss', canonical: 'mL', units: { mL: 1, 'mL/30min': 1 } },
    concentration: { label: 'Product concentration', canonical: 'kg/m3', units: { ppb: 2.853010174, 'kg/m3': 1, 'g/L': 1 } },
    rop:         { label: 'Rate of penetration', canonical: 'm/hr', units: { 'ft/hr': FT, 'm/hr': 1 } },
    dogleg:      { label: 'Dogleg / build / turn rate', canonical: 'deg/30m', units: { 'deg/100ft': 30 / (100 * FT), 'deg/30m': 1, 'deg/10m': 3 } },
    angle:       { label: 'Angle', canonical: 'deg', units: { deg: 1 } },
    displacement:{ label: 'Pump displacement', canonical: 'm3/stk', units: { 'bbl/stk': BBL, 'gal/stk': GAL, 'L/stk': 0.001, 'm3/stk': 1 } },
    mass:        { label: 'Mass', canonical: 'kg', units: { kg: 1, lb: 0.45359237, MT: 1000 } },
    concentration_ion: { label: 'Ion concentration', canonical: 'mg/L', units: { 'mg/L': 1, ppm: 1 } },
    voltage:     { label: 'Electrical stability', canonical: 'V', units: { V: 1 } },
    percent:     { label: 'Percent', canonical: '%', units: { '%': 1, fraction: 100 } },
    screen_opening: { label: 'Screen opening', canonical: 'um', units: { um: 1, mm: 1000, in: 25400 } },
    // Marsh funnel time is measured for one quart; it is kept in s/qt (a time for another volume is not
    // proportional, so no conversion is offered).
    funnel_viscosity: { label: 'Funnel viscosity', canonical: 's/qt', units: { 's/qt': 1 } },
    // Weight on bit and hook loads: 1 lbf = 4.4482216152605 N (exact by definition of the pound and g0);
    // 1 tonne-force = 9.80665 kN.
    force:       { label: 'Force (WOB, hook load)', canonical: 'kN', units: { klb: 4.4482216152605, kN: 1, lbf: 0.0044482216152605, tonf: 9.80665 } },
    // Torque (drilling and off-bottom): 1 ft·lbf = 0.3048 m × 4.4482216152605 N = 1.3558179483314004 N·m.
    torque:      { label: 'Torque', canonical: 'kN.m', units: { 'ft.lbf': 0.0013558179483314004, 'kft.lbf': 1.3558179483314004, 'kN.m': 1, 'N.m': 0.001 } },
    // Pipe weight per length: 1 lb/ft = 0.45359237 kg / 0.3048 m = 1.4881639435695537 kg/m.
    linear_weight: { label: 'Weight per length', canonical: 'kg/m', units: { 'lb/ft': 0.45359237 / FT, 'kg/m': 1 } },
    rotary_speed: { label: 'Rotary speed', canonical: 'rpm', units: { rpm: 1 } },
    // Nozzle flow area: 1 in² = 645.16 mm² (exact).
    area:        { label: 'Area (TFA)', canonical: 'mm2', units: { in2: 645.16, mm2: 1 } },
    time_hours:  { label: 'Time', canonical: 'hr', units: { hr: 1 } },
    // Filter cake thickness: read in 32nds of an inch (API RP 13B) or in mm; 1/32 in = 0.79375 mm (exact).
    cake_thickness: { label: 'Filter cake thickness', canonical: 'mm', units: { '1/32in': 0.79375, mm: 1 } },
    // Titration volumes (Pm, Pf, Mf, whole-mud alkalinity) in mL of acid.
    titration: { label: 'Titration volume', canonical: 'mL', units: { mL: 1 } },
    // Consistency index K of the power law and Herschel-Bulkley models: 1 lb·sⁿ/100ft² = 0.4788026 Pa·sⁿ,
    // 1 dyne·sⁿ/cm² = 0.1 Pa·sⁿ.
    consistency: { label: 'Consistency index K', canonical: 'Pa.s^n', units: { 'lb.s^n/100ft2': 0.4788026, 'Pa.s^n': 1, 'dyne.s^n/cm2': 0.1 } },
    // Hydraulics (16.0): annular and pipe velocity, nozzle jet velocity, hydraulic power (1 hp = 745.699872 W,
    // mechanical horsepower) and power per bit area (HSI, 1 hp/in² = 0.745699872 kW / 6.4516 cm²).
    velocity: { label: 'Velocity (annular, pipe)', canonical: 'm/min', units: { 'ft/min': FT, 'm/min': 1, 'm/s': 60 } },
    jet_velocity: { label: 'Jet velocity', canonical: 'm/s', units: { 'ft/s': FT, 'm/s': 1 } },
    power: { label: 'Hydraulic power', canonical: 'kW', units: { hp: 0.745699872, kW: 1 } },
    // Pipe capacity and displacement per length: 1 bbl/ft = 0.158987294928 m³ / 0.3048 m = 0.521612 m³/m.
    pipe_capacity: { label: 'Pipe capacity / displacement', canonical: 'm3/m', units: { 'bbl/ft': BBL / FT, 'm3/m': 1, 'L/m': 0.001 } },
    power_density: { label: 'Power per bit area (HSI)', canonical: 'kW/cm2', units: { 'hp/in2': 0.745699872 / 6.4516, 'kW/cm2': 1 } },
  };

  // Display names for unit codes.
  const LABELS = {
    'kg/m3': 'kg/m³', m3: 'm³', 'm3/min': 'm³/min', 'm3/hr': 'm³/hr', degC: '°C', degF: '°F', 'mPa.s': 'mPa·s',
    'lb/100ft2': 'lb/100ft²', 'deg/100ft': '°/100ft', 'deg/30m': '°/30m', 'deg/10m': '°/10m', deg: '°',
    'm3/stk': 'm³/stk', um: 'µm', 'g/cc': 'g/cm³', in2: 'in²', mm2: 'mm²',
    '1/32in': '1/32 in', 'lb.s^n/100ft2': 'lb·sⁿ/100ft²', 'Pa.s^n': 'Pa·sⁿ', 'dyne.s^n/cm2': 'dyne·sⁿ/cm²', 'hp/in2': 'hp/in²', 'kW/cm2': 'kW/cm²', 'm3/m': 'm³/m', 'ft.lbf': 'ft·lbf', 'kft.lbf': 'kft·lbf', 'kN.m': 'kN·m', 'N.m': 'N·m',
  };

  const PROFILES = {
    oilfield: {
      depth: 'ft', length: 'in', dimension: 'ft', hole_size: 'in', mud_weight: 'ppg', density: 'sg', flow_rate: 'gpm',
      pressure: 'psi', temperature: 'degF', volume: 'bbl', viscosity: 'cP', stress: 'lb/100ft2', fluid_loss: 'mL',
      concentration: 'ppb', rop: 'ft/hr', dogleg: 'deg/100ft', angle: 'deg', displacement: 'bbl/stk', mass: 'lb',
      concentration_ion: 'mg/L', voltage: 'V', percent: '%', screen_opening: 'um', funnel_viscosity: 's/qt',
      force: 'klb', torque: 'ft.lbf', linear_weight: 'lb/ft', rotary_speed: 'rpm', area: 'in2', time_hours: 'hr',
      cake_thickness: '1/32in', titration: 'mL', consistency: 'lb.s^n/100ft2',
      velocity: 'ft/min', jet_velocity: 'ft/s', power: 'hp', power_density: 'hp/in2', pipe_capacity: 'bbl/ft',
    },
    si: {
      depth: 'm', length: 'mm', dimension: 'm', hole_size: 'mm', mud_weight: 'kg/m3', density: 'kg/m3', flow_rate: 'm3/hr',
      pressure: 'kPa', temperature: 'degC', volume: 'm3', viscosity: 'cP', stress: 'Pa', fluid_loss: 'mL',
      concentration: 'kg/m3', rop: 'm/hr', dogleg: 'deg/30m', angle: 'deg', displacement: 'm3/stk', mass: 'kg',
      concentration_ion: 'mg/L', voltage: 'V', percent: '%', screen_opening: 'um', funnel_viscosity: 's/qt',
      force: 'kN', torque: 'kN.m', linear_weight: 'kg/m', rotary_speed: 'rpm', area: 'mm2', time_hours: 'hr',
      cake_thickness: 'mm', titration: 'mL', consistency: 'Pa.s^n',
      velocity: 'm/min', jet_velocity: 'm/s', power: 'kW', power_density: 'kW/cm2', pipe_capacity: 'm3/m',
    },
  };

  // Aliases so imported headers like "Depth (ft)" or "MW [lb/gal]" resolve to a unit code.
  const ALIASES = {
    feet: 'ft', foot: 'ft', "'": 'ft', metre: 'm', meter: 'm', meters: 'm', metres: 'm', mtr: 'm',
    inch: 'in', inches: 'in', '"': 'in', millimetre: 'mm', millimeter: 'mm',
    'lb/gal': 'ppg', 'lbm/gal': 'ppg', 'lb/ft3': 'pcf', 'lb/cuft': 'pcf', 'kg/m³': 'kg/m3', 'kg/l': 'sg', 's.g.': 'sg', 'g/cm3': 'g/cc', 'g/cm³': 'g/cc',
    'gal/min': 'gpm', usgpm: 'gpm', 'm³/hr': 'm3/hr', 'm3/h': 'm3/hr', 'm³/h': 'm3/hr', 'm³/min': 'm3/min', 'l/min': 'L/min', lpm: 'L/min', bpm: 'bbl/min',
    'kpa': 'kPa', 'mpa': 'MPa', psig: 'psi',
    '°f': 'degF', f: 'degF', degf: 'degF', '°c': 'degC', c: 'degC', degc: 'degC',
    barrels: 'bbl', bbls: 'bbl', 'm³': 'm3', cum: 'm3', litre: 'L', liter: 'L', litres: 'L', l: 'L',
    cp: 'cP', 'mpa.s': 'mPa.s', 'mpa·s': 'mPa.s',
    'lb/100ft²': 'lb/100ft2', 'lbf/100ft2': 'lb/100ft2', 'lb/100 ft2': 'lb/100ft2', pa: 'Pa',
    ml: 'mL', 'ml/30min': 'mL/30min', 'ml/30 min': 'mL/30min', cc: 'mL', 'cc/30min': 'mL/30min',
    'lb/bbl': 'ppb', 'kg/m³ ': 'kg/m3', 'g/l': 'g/L',
    'ft/h': 'ft/hr', 'm/h': 'm/hr', fph: 'ft/hr',
    '°/100ft': 'deg/100ft', 'deg/100 ft': 'deg/100ft', '°/30m': 'deg/30m', 'deg/30 m': 'deg/30m', '°': 'deg', degrees: 'deg', degree: 'deg',
    'bbl/stroke': 'bbl/stk', 'gal/stroke': 'gal/stk', ppm: 'ppm', 'mg/l': 'mg/L', v: 'V', volts: 'V', pct: '%', percent: '%',
    micron: 'um', microns: 'um', 'µm': 'um', μm: 'um',
    'kips': 'klb', kip: 'klb', 'k lbs': 'klb', 'klbs': 'klb', 'klbf': 'klb', 'lbs': 'lbf', 'kn': 'kN', 'ton': 'tonf', tons: 'tonf', 't': 'tonf', mt: 'tonf',
    'lbs/ft': 'lb/ft', 'ppf': 'lb/ft', '#/ft': 'lb/ft', 'lbm/ft': 'lb/ft', 'kg/mtr': 'kg/m', 'in²': 'in2', 'sq in': 'in2', 'sq.in': 'in2', 'mm²': 'mm2',
    hrs: 'hr', hours: 'hr', h: 'hr', 'r/min': 'rpm',
    'sec/qt': 's/qt', 's/quart': 's/qt', 'sec/quart': 's/qt', 'sec': 's/qt', s: 's/qt',
  };

  function resolveUnit(quantity, unit) {
    const q = QUANTITIES[quantity];
    if (!q) throw new Error(`Unknown quantity: ${quantity}`);
    if (unit === undefined || unit === null || unit === '') return q.canonical;
    const raw = String(unit).trim();
    if (raw in q.units) return raw;
    const low = raw.toLowerCase();
    const hit = Object.keys(q.units).find((u) => u.toLowerCase() === low);
    if (hit) return hit;
    const alias = ALIASES[low];
    if (alias && alias in q.units) return alias;
    return null;
  }

  function isBlank(v) { return v === undefined || v === null || v === '' || (typeof v === 'number' && Number.isNaN(v)); }

  function toCanonical(value, quantity, unit) {
    if (isBlank(value)) return null;
    const v = Number(value);
    if (!Number.isFinite(v)) throw new Error(`Not a number: ${value}`);
    const u = resolveUnit(quantity, unit);
    if (u === null) throw new Error(`Unit "${unit}" is not valid for ${QUANTITIES[quantity].label.toLowerCase()}`);
    if (quantity === 'temperature' && u === 'degF') return (v - 32) * 5 / 9;
    return v * QUANTITIES[quantity].units[u];
  }

  function fromCanonical(value, quantity, unit) {
    if (isBlank(value)) return null;
    const v = Number(value);
    const u = resolveUnit(quantity, unit);
    if (u === null) throw new Error(`Unit "${unit}" is not valid for ${QUANTITIES[quantity].label.toLowerCase()}`);
    if (quantity === 'temperature' && u === 'degF') return v * 9 / 5 + 32;
    return v / QUANTITIES[quantity].units[u];
  }

  function convert(value, quantity, fromUnit, toUnit) {
    return fromCanonical(toCanonical(value, quantity, fromUnit), quantity, toUnit);
  }

  // Pull a unit out of a header such as "Planned TD (ft)" or "MW [ppg]".
  function unitFromHeader(header) {
    const m = String(header || '').match(/[([]\s*([^)\]]+?)\s*[)\]]\s*$/);
    return m ? m[1] : null;
  }

  const label = (u) => LABELS[u] || u;

  // Default number of decimals per display unit.
  const DECIMALS = {
    ft: 1, m: 2, in: 3, mm: 1, ppg: 2, pcf: 1, sg: 3, 'kg/m3': 0, 'g/cc': 3, gpm: 0, 'bbl/min': 2, 'm3/hr': 2, 'm3/min': 3,
    psi: 0, kPa: 0, bar: 1, degF: 0, degC: 1, bbl: 1, m3: 2, cP: 0, Pa: 1, 'lb/100ft2': 0, ppb: 2, 'deg/100ft': 2, 'deg/30m': 2,
    deg: 2, 'bbl/stk': 4, 'm3/stk': 5, 'gal/stk': 3, 'L/stk': 2, '1/32in': 0, 'Pa.s^n': 3, 'lb.s^n/100ft2': 3, 'dyne.s^n/cm2': 2, mL: 1, 'bbl/ft': 5, 'm3/m': 5, 'L/m': 2, 'ft.lbf': 0, 'kft.lbf': 1, 'kN.m': 2, 'N.m': 0,
  };

  function format(value, quantity, unit, decimals) {
    if (isBlank(value)) return '';
    const v = fromCanonical(value, quantity, unit);
    const d = decimals ?? DECIMALS[resolveUnit(quantity, unit)] ?? 2;
    return Number(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: d });
  }

  return { QUANTITIES, PROFILES, LABELS, resolveUnit, toCanonical, fromCanonical, convert, unitFromHeader, label, format, DECIMALS };
}));
