'use strict';
// Read-only interface for Daily Mud Reporting and future engineering modules (hydraulics, ECD, sag, optimiser).
// Everything is returned in canonical SI units with the unit named in each key; callers convert for display.

const methods = {
  // The whole well master for one well. Uses the approved revision of each dataset when there is one,
  // otherwise the current draft (flagged by its status).
  wellMaster(wellId) {
    const well = this.getWellMaster(wellId);
    if (!well) throw new Error('Well not found.');
    const programme = this.currentProgramme(wellId);
    const mud = this.currentMudProgramme(wellId);
    const survey = this.currentSurvey(wellId);
    const formations = this.currentFormationSet(wellId);
    const strip = (x) => { if (!x) return null; const { issues, ...rest } = x; return rest; };
    return {
      schema: 'well-master/1',
      canonical_units: { depth: 'm', hole_and_casing_size: 'mm', mud_weight: 'kg/m3', volume: 'm3', flow_rate: 'm3/min', pressure: 'kPa', temperature: 'degC', viscosity: 'mPa.s', yield_point_and_gels: 'Pa', dogleg: 'deg/30m' },
      generated_at: new Date().toISOString(),
      well,
      setup: { status: well.setup_status, approved_at: well.setup_approved_at, approved_by: well.setup_approved_by },
      display_units: this.wellUnits(wellId),
      currency: this.getWellCurrency(wellId),
      products: this.listWellProducts(wellId),
      formulations: this.listWellFormulations(wellId),
      drilling_programme: strip(programme),
      mud_programme: strip(mud),
      survey: strip(survey),
      formations: strip(formations),
      pits: this.listPits(wellId),
      pumps: this.listPumps(wellId),
      solids_control: this.listSolids(wellId),
    };
  },
  // Geometry for hydraulics / ECD: hole sections with casing, and the trajectory.
  wellGeometry(wellId) {
    const p = this.currentProgramme(wellId);
    const s = this.currentSurvey(wellId);
    return {
      sections: p ? p.rows.map((r) => ({ hole_section: r.hole_section, hole_size_mm: r.hole_size_mm, casing_size_mm: r.casing_size_mm, start_md_m: r.start_md_m, td_md_m: r.td_md_m, mud_system: r.mud_system })) : [],
      programme_status: p ? p.status : null,
      trajectory: s ? s.rows.map((r) => ({
        md_m: r.md_m, inc_deg: r.inc_deg, azi_deg: r.azi_deg,
        tvd_m: r.tvd_m ?? r.tvd_calc_m, northing_m: r.northing_m ?? r.northing_calc_m, easting_m: r.easting_m ?? r.easting_calc_m,
        tvd_source: r.tvd_m !== null ? 'imported' : 'calculated',
      })) : [],
      survey_status: s ? s.status : null,
    };
  },
  // Pump data in the form hydraulics needs.
  pumpSpecifications(wellId) {
    return this.listPumps(wellId).pumps.map((p) => ({
      pump_code: p.pump_code, name: p.name, pump_type: p.pump_type, cylinders: p.cylinders, acting: p.acting,
      liner_id_mm: p.liner_id_mm, rod_diameter_mm: p.rod_diameter_mm, stroke_length_mm: p.stroke_length_mm,
      displacement_m3stk: p.performance.displacement_m3stk, displacement_source: p.performance.displacement_source,
      vol_efficiency: p.vol_efficiency, mech_efficiency: p.mech_efficiency, max_spm: p.max_spm, max_pressure_kpa: p.max_pressure_kpa,
      in_service: !!p.in_service, spm: p.spm,
    }));
  },
};

const perms = { wellMaster: 'read', wellGeometry: 'read', pumpSpecifications: 'read' };
module.exports = { methods, perms };
