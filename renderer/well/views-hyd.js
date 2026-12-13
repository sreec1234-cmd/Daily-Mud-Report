'use strict';
/* global $, $$, esc, call, can, dv, dn, cv, ul, uh, issuesList, secHead */
// 16.0 Hydraulics (daily report): the results of src/stage2/hydraulics.js laid out like the daily mud report sheet:
// Rheology / Hydraulics by annular section, Pressure losses, ECD / ESD, Bit data / fluid properties, circulation.

// d: hydraulicsReport. hy: { check_no, motor_kpa, tools_kpa, cuttings_kgm3 } (edited here).
// ctx: { changed() → Promise of a new hydraulicsReport }.
function hydTab(body, d, hy, ctx) {
  const ro = !can('edit');
  const r = d.result;
  const q = (v, k, dd = 1) => (v === null || v === undefined ? '–' : dv(v, k, dd));
  const pct = (v) => (v === null || v === undefined ? '–' : `${v.toFixed(1)} %`);
  const pair = (a, b) => `${a} / ${b}`;
  const checkOpts = (r.checks || []).map((c) => `<option value="${c.no}" ${c.no === r.check_no ? 'selected' : ''} ${c.usable ? '' : 'disabled'}>Check ${c.no}${c.time ? ` · ${esc(c.time)}` : ''}${c.mw_kgm3 ? ` · ${esc(dv(c.mw_kgm3, 'mud_weight', 2))} ${esc(ul('mud_weight'))}` : ''}${c.usable ? '' : ' (no 600/300)'}</option>`).join('');
  const inp = (k, quantity, ph) => `<span class="qty"><input data-hy="${k}" type="number" step="any" min="0" value="${esc(dn(hy[k], quantity))}" placeholder="${esc(ph)}" ${ro ? 'readonly' : ''}><span class="u">${esc(ul(quantity))}</span></span>`;
  const head = `${secHead('2.16', `<span class="muted sec-sub">report #${esc(d.report_no)}${r.ok ? ` · ${esc(r.string_name || '')}` : ''}</span>`)}
    <div class="toolbar hyd-inputs" style="gap:12px;align-items:flex-end;flex-wrap:wrap">
      <div class="field"><label>Mud check (10.0)</label><select data-hy="check_no" ${ro ? 'disabled' : ''}>${checkOpts || '<option value="">No mud check</option>'}</select></div>
      <div class="field"><label title="Standpipe, rotary hose, swivel and kelly / top drive">Surface equipment</label><select data-hy="surface_case" ${ro ? 'disabled' : ''}>${[[4, 'Case 4: 4" standpipe, 3" hose, top drive / 4" kelly'], [3, 'Case 3: 4" standpipe, 3" hose, 3¼" kelly'], [2, 'Case 2: 3½" standpipe, 2½" hose, 3½" kelly'], [1, 'Case 1: 3" standpipe, 2" hose, 2¼" kelly'], [0, 'Not counted']].map(([v, l]) => `<option value="${v}" ${(hy.surface_case ?? 4) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      <div class="field"><label>Motor pressure loss</label>${inp('motor_kpa', 'pressure', '0')}</div>
      <div class="field"><label>Downhole tools pressure loss</label>${inp('tools_kpa', 'pressure', '0')}</div>
      <div class="field"><label>Cuttings density</label>${inp('cuttings_kgm3', 'density', dv(d.cuttings_default_kgm3, 'density', 2))}</div>
    </div>`;
  if (!r.ok) {
    body.innerHTML = `${head}<div class="notice" id="hyReason">Hydraulics not worked out: ${esc(r.reason)}.</div>${hydHints()}`;
    hydBind(body, hy, ctx);
    return;
  }
  const S = r.sections;
  const L = r.losses; const P = L.pct || {};
  const label = (s) => `${s.kind === 'cased' ? 'Csg' : 'OH'} ${dv(s.hole_mm, 'hole_size', 3)}${s.washout > 1 ? '*' : ''} × ${s.pipe || dv(s.od_mm, 'length', 3)}`;
  const row = (name, f) => `<tr><th>${name}</th>${S.map((s) => `<td class="num">${f(s)}</td>`).join('')}</tr>`;
  const regime = (x) => (x ? `<span class="tag ${x === 'laminar' ? 'ok' : x === 'turbulent' ? 'bad' : ''}">${esc(x)}</span>` : '–');
  const C = r.circulation;
  const circ = (k, name) => `<tr><th>${name}</th><td class="num">${C[k].strokes === null ? '–' : Math.round(C[k].strokes).toLocaleString('en-US')}</td><td class="num">${C[k].minutes === null ? '–' : Math.round(C[k].minutes).toLocaleString('en-US')}</td><td class="num muted">${esc(q(C[k].volume_m3, 'volume', 1))}</td></tr>`;
  const ecd = (x, a, b) => (x ? pair(esc(q(x[a], 'mud_weight', 2)), esc(q(x[b], 'mud_weight', 2))) : '–');
  const bit = r.bit;
  body.innerHTML = `${head}
    <h3>Rheology / Hydraulics</h3>
    <div class="checks"><table class="data compact hyd-sheet" id="hyT"><thead><tr><th>Type</th>${S.map((s) => `<th class="num" title="${esc(`${dv(s.from_m, 'depth', 0)}–${dv(s.to_m, 'depth', 0)} ${ul('depth')}`)}">${esc(label(s))}</th>`).join('')}</tr></thead><tbody>
      ${row(uh('Length', 'depth'), (s) => esc(q(s.length_m, 'depth', 0)))}
      ${row(uh('Ann. Vel.', 'velocity'), (s) => esc(q(s.ann_vel_mmin, 'velocity', 0)))}
      ${row(uh('Crit. Vel.', 'velocity'), (s) => `<span class="${s.ann_vel_mmin > s.crit_vel_mmin ? 'out' : ''}">${esc(q(s.crit_vel_mmin, 'velocity', 0))}</span>`)}
      ${row(uh('DS Vel.', 'velocity'), (s) => esc(q(s.ds_vel_mmin, 'velocity', 0)))}
      ${row(uh('DS P. Loss', 'pressure'), (s) => esc(q(s.ds_loss_kpa, 'pressure', 0)))}
      ${row(uh('Ann. P. Loss', 'pressure'), (s) => esc(q(s.ann_loss_kpa, 'pressure', 0)))}
      ${row('Annular flow', (s) => regime(s.ann_regime))}
    </tbody></table></div>
    <div class="hyd-grid">
      <div><h3>Pressure losses</h3>
        <table class="data compact hyd-sheet" id="hyLoss"><tbody>
          <tr class="hl"><th>${uh('Total P. Loss', 'pressure')}</th><td class="num"><b>${esc(q(L.total_kpa, 'pressure', 0))}</b></td><td class="num"></td></tr>
          <tr><th>${uh('Surface equip. loss', 'pressure')} / %</th><td class="num">${esc(q(L.surface_kpa, 'pressure', 0))}</td><td class="num">${esc(pct(P.surface))}</td></tr>
          <tr><th>${uh('Bit Loss', 'pressure')} / %</th><td class="num">${esc(q(L.bit_kpa, 'pressure', 0))}</td><td class="num">${esc(pct(P.bit))}</td></tr>
          <tr><th>${uh('DS Loss', 'pressure')} / %</th><td class="num">${esc(q(L.ds_kpa, 'pressure', 0))}</td><td class="num">${esc(pct(P.ds))}</td></tr>
          <tr><th>${uh('Ann. Loss', 'pressure')} / %</th><td class="num">${esc(q(L.ann_kpa, 'pressure', 0))}</td><td class="num">${esc(pct(P.ann))}</td></tr>
          <tr><th>${uh('DH Tools P. Loss', 'pressure')} / %</th><td class="num">${esc(q(L.tools_kpa, 'pressure', 0))}</td><td class="num">${esc(pct(P.tools))}</td></tr>
          <tr><th>${uh('Motor P. Loss', 'pressure')} / %</th><td class="num">${esc(q(L.motor_kpa, 'pressure', 0))}</td><td class="num">${esc(pct(P.motor))}</td></tr>
          <tr class="hl"><th>${uh('Pump pressure (9.0)', 'pressure')}</th><td class="num"><b>${r.pump ? esc(q(r.pump.measured_kpa, 'pressure', 0)) : '–'}</b></td><td class="num ${r.pump && r.pump.diff_pct !== null && Math.abs(r.pump.diff_pct) > 20 ? 'out' : ''}">${r.pump && r.pump.diff_pct !== null ? `${r.pump.diff_pct > 0 ? '+' : ''}${r.pump.diff_pct.toFixed(1)} % vs total` : '<span class="muted small">enter it in 9.0</span>'}</td></tr>
        </tbody></table>
        <h3>Circulation</h3>
        <table class="data compact hyd-sheet" id="hyCirc"><thead><tr><th></th><th class="num">Strokes</th><th class="num">Minutes</th><th class="num">${uh('Volume', 'volume')}</th></tr></thead><tbody>
          ${circ('surf_bit', 'Surf. – Bit')}${circ('bottoms_up', 'Btm up')}${circ('surf_surf', 'Surf. – Surf.')}${circ('pits', 'Pits')}
        </tbody></table>
        <div class="muted small">${esc(q(r.flow_m3min, 'flow_rate', 0))} ${esc(ul('flow_rate'))} at ${esc(r.spm ?? '–')} SPM${C.per_stroke_m3 ? ` · ${esc(dv(C.per_stroke_m3, 'displacement', 4))} ${esc(ul('displacement'))}` : ''}</div></div>
      <div><h3>ECD / ESD</h3>
        <table class="data compact hyd-sheet" id="hyEcd"><tbody>
          <tr><th>ECD / + Cut at Shoe ${r.shoe ? `<span class="muted small">(${esc(q(r.shoe.md_m, 'depth', 0))} ${esc(ul('depth'))})</span>` : ''} <span class="u">(${esc(ul('mud_weight'))})</span></th><td class="num">${ecd(r.shoe, 'ecd_kgm3', 'ecd_cut_kgm3')}</td></tr>
          <tr><th>ECD / + Cut at TD <span class="u">(${esc(ul('mud_weight'))})</span></th><td class="num">${ecd(r.td, 'ecd_kgm3', 'ecd_cut_kgm3')}</td></tr>
          <tr><th>ESD / + Cut at Shoe <span class="u">(${esc(ul('mud_weight'))})</span></th><td class="num">${ecd(r.shoe, 'esd_kgm3', 'esd_cut_kgm3')}</td></tr>
          <tr><th>ESD / + Cut at TD <span class="u">(${esc(ul('mud_weight'))})</span></th><td class="num">${ecd(r.td, 'esd_kgm3', 'esd_cut_kgm3')}</td></tr>
        </tbody></table>
        <h3>Bit data / fluid properties</h3>
        <table class="data compact hyd-sheet" id="hyBit"><tbody>
          <tr><th>${uh('Bit JV', 'jet_velocity')}</th><td class="num">${esc(bit ? q(bit.jet_ms, 'jet_velocity', 0) : '–')}</td></tr>
          <tr><th>Bit HHP / HSI <span class="u">(${esc(ul('power'))} / ${esc(ul('power_density'))})</span></th><td class="num">${bit ? pair(esc(q(bit.hhp_kw, 'power', 0)), esc(bit.hsi_kwcm2 === null ? '–' : dv(bit.hsi_kwcm2, 'power_density', 2))) : '–'}</td></tr>
          <tr><th>PV / YP <span class="u">(${esc(ul('viscosity'))} / ${esc(ul('stress'))})</span></th><td class="num">${pair(esc(dv(r.rheology.pv_cp, 'viscosity', 1)), esc(dv(r.rheology.yp_pa, 'stress', 1)))}</td></tr>
          <tr><th>n / K pipe · annulus</th><td class="num">${esc(r.rheology.n_pipe.toFixed(3))} / ${esc(r.rheology.k_pipe.toFixed(3))} · ${esc(r.rheology.n_ann.toFixed(3))} / ${esc(r.rheology.k_ann.toFixed(3))}</td></tr>
        </tbody></table>
        <div class="muted small">Mud check ${esc(r.check_no)} · ${esc(dv(r.mw_kgm3, 'mud_weight', 2))} ${esc(ul('mud_weight'))}${r.rop_mh ? ` · ROP ${esc(dv(r.rop_mh, 'rop', 1))} ${esc(ul('rop'))} · cuttings ${esc((r.cuttings_fraction * 100).toFixed(2))} % of the annulus` : ''} · TVD from ${esc(r.survey_source || 'MD (no survey)')}</div></div>
    </div>
    <h3>Checks</h3>
    <div id="hyChecks">${issuesList([...r.errors.map((m) => ({ severity: 'error', message: m })), ...r.warnings.map((m) => ({ severity: 'warning', message: m }))], 'All data needed is there.')}</div>
    ${hydHints()}`;
  hydBind(body, hy, ctx);
}

function hydHints() {
  return `<ul class="hint" style="line-height:1.6">
    <li>From the report: hole and drill string (1.0 to 5.0, BHA of the report), nozzles and bit size (4.0), ROP (9.0), mud weight and Fann readings of the chosen check (10.0), flow rate and SPM of the running pumps (11.0), active pit volume (14.0), TVD from the actual survey (else the planned survey). Pump pressure from 9.0. Entered here: the surface equipment case (default case 4), the motor and downhole tool pressure losses and the cuttings density (default SG 2.6).</li>
    <li>API RP 13D power law: pipe n = 3.32 log(θ600/θ300), K = 5.11 θ600/1022ⁿ; annulus n = 0.657 log(θ100/θ3), K = 5.11 θ100/170.2ⁿ. Velocity = 24.51 Q / D² ft/min; Reynolds number = 928 D V ρ / μ; friction factor 16/Re in the pipe and 24/Re in the annulus (laminar), a/Re^b (turbulent) or between; ΔP = f V² ρ L / (25.81 D). Critical velocity: where the Reynolds number reaches 3470 − 1370 n. Full-gauge parts (bit, stabilisers) are left out; washout (3.0) widens the open hole.</li>
    <li>Bit: ΔP = ρ Q² / (10858 TFA²) psi (nozzle coefficient 0.95), jet velocity = 0.3208 Q / TFA ft/s, HHP = ΔP Q / 1714, HSI = HHP / bit area. Surface equipment: ΔP = 0.00001 Cse ρ (PV/ρ)^0.14 Q^1.86 psi, Cse = 22, 8, 5, 4 for cases 1 to 4. Total = surface equipment + drill string + bit + annulus + downhole tools + motor: what the pumps work against, compared with the pump pressure of 9.0 (a difference over 20 % is flagged).</li>
    <li>ECD = MW + annular pressure loss above the depth / (0.052 × TVD), at the deepest casing shoe and at TD. ESD = MW (no downhole temperature or pressure correction). + Cut: cuttings in the annulus at ROP × bit area ÷ (that + flow rate), at the cuttings density.</li>
    <li>Strokes = volume ÷ (flow rate ÷ SPM), minutes = volume ÷ flow rate: surface to bit = drill string capacity, bottoms up = annular volume, pits = active pit volume. The results are kept with the report when it is saved.</li>
  </ul>`;
}

function hydBind(body, hy, ctx) {
  let t;
  $$('[data-hy]', body).forEach((el) => {
    el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
      const k = el.dataset.hy;
      hy[k] = k === 'check_no' || k === 'surface_case' ? (el.value !== '' ? Number(el.value) : null) : cv(el.value, k === 'cuttings_kgm3' ? 'density' : 'pressure');
      clearTimeout(t);
      // Worked out again after a pause in typing; the cursor stays in the field.
      t = setTimeout(async () => {
        await ctx.changed();
        const again = $(`[data-hy="${k}"]`, body);
        if (again && el.tagName !== 'SELECT') { again.focus(); const n = again.value.length; try { again.setSelectionRange(n, n); } catch (e) { /* number inputs */ } }
      }, el.tagName === 'SELECT' ? 0 : 500);
    });
  });
}
