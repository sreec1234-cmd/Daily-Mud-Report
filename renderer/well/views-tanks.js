'use strict';
/* global $, $$, esc, dv, concFmt, concUnitLabel */
// Tank schematic (14.0 Fluid inventory): every pit of the well drawn as a tank filled to its closing volume, grouped
// by its status on the report (Active system or Reserve), with the product concentration in each tank.
// Volumes: closing volume of 14.0 (as on screen) and the capacity of the Well configuration (Mud pit configuration).
// Concentration in a tank = mass of the product in it ÷ its volume, from the mass balance of 15.0 Product
// concentration (the active system is one well-mixed pool; each Reserve tank is a pool of its own).

const TANK_SCH = { product: 'all' };
const TANK_FILL = { active: 'var(--tk-active)', reserve: 'var(--tk-reserve)', hole: 'var(--tk-hole)' };

// One tank as SVG: outline, liquid to the fill level (capped at the top, red line when over capacity).
function tankSvg(l, role) {
  const W = 92; const H = 104; const x0 = 6; const y0 = 8; const w = W - 12; const h = H - 16;
  const cap = l.capacity_m3 > 0 ? l.capacity_m3 : null;
  const v = Math.max(0, Number(l.closing_m3) || 0);
  const frac = l.kind === 'hole' ? (v > 0 ? 1 : 0) : cap ? Math.min(1, v / cap) : (v > 0 ? 0.5 : 0);
  const over = cap && v > cap * 1.000001;
  const lh = h * frac;
  const fill = over ? 'var(--danger)' : TANK_FILL[role] || TANK_FILL.reserve;
  const ticks = [0.25, 0.5, 0.75].map((f) => `<line x1="${x0}" x2="${x0 + 6}" y1="${y0 + h * (1 - f)}" y2="${y0 + h * (1 - f)}" class="tk-tick"/>`).join('');
  const shape = l.kind === 'hole'
    ? `<path d="M${x0 + w * 0.3},${y0} V${y0 + h - 8} Q${x0 + w / 2},${y0 + h + 6} ${x0 + w * 0.7},${y0 + h - 8} V${y0}" class="tk-wall"/>`
    : `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" rx="4" class="tk-wall"/>`;
  const liquid = l.kind === 'hole'
    ? (lh > 0 ? `<rect x="${x0 + w * 0.3 + 1}" y="${y0 + 1}" width="${w * 0.4 - 2}" height="${h - 2}" fill="${fill}" opacity=".85"/>` : '')
    : (lh > 0 ? `<rect x="${x0 + 1}" y="${y0 + h - lh}" width="${w - 2}" height="${Math.max(0, lh - 1)}" rx="3" fill="${fill}" opacity=".85"/>` : '');
  const colour = l.color && l.kind !== 'hole' ? `<rect x="${x0 + w - 12}" y="${y0 + 4}" width="8" height="8" rx="2" fill="${esc(l.color)}" class="tk-sw"><title>Fluid type colour (Well configuration)</title></rect>` : '';
  return `<svg class="tk-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(l.name)}">${liquid}${shape}${l.kind === 'hole' ? '' : ticks}${colour}${over ? `<line x1="${x0 - 3}" x2="${x0 + w + 3}" y1="${y0}" y2="${y0}" stroke="var(--danger)" stroke-width="2"/>` : ''}</svg>`;
}

// el: container. c: check of 14.0 (locations with closing_m3, capacity_m3, system, system_before). d: concentrationReport
// (or null while it loads). err: message when the concentrations could not be worked out.
function tankSchematic(el, c, d, err) {
  if (!el) return;
  const vol = (v, dd = 1) => (v === null || v === undefined ? '–' : dv(v, 'volume', dd));
  const prods = d ? d.products : [];
  if (TANK_SCH.product !== 'all' && !prods.some((p) => String(p.product_id) === String(TANK_SCH.product))) TANK_SCH.product = 'all';
  const shown = TANK_SCH.product === 'all' ? prods : prods.filter((p) => String(p.product_id) === String(TANK_SCH.product));
  const concOf = new Map(d ? d.locations.map((x) => [x.key, x]) : []);
  const card = (l) => {
    const role = l.kind === 'hole' ? 'hole' : l.system === 'reserve' ? 'reserve' : 'active';
    const changed = l.kind !== 'hole' && l.system_before && l.system_before !== l.system;
    const pct = l.fill_pct;
    const lvl = pct === null || pct === undefined ? '' : pct > 100.0001 ? 'over' : pct >= 90 ? 'high' : pct < 20 ? 'low' : 'ok';
    const delta = (Number(l.closing_m3) || 0) - (Number(l.opening_m3) || 0);
    // An equalized tank: the product mass and volume of its pits added up.
    const x = l.members ? l.members.map((mm) => concOf.get(mm.key)).filter(Boolean).reduce((a, y) => { a.volume_m3 += y.volume_m3 || 0; for (const [p, m] of Object.entries(y.mass || {})) a.mass[p] = (a.mass[p] || 0) + m; return a; }, { volume_m3: 0, mass: {} }) : concOf.get(l.key);
    const conc = !d ? `<div class="muted small">${esc(err || 'Working out the concentrations…')}</div>`
      : !shown.length ? '<div class="muted small">No products in the well yet.</div>'
        : `<table class="tk-conc">${shown.map((p) => {
          const m = x && x.mass ? Number(x.mass[p.product_id]) || 0 : 0;
          const cc = x && x.volume_m3 > 1e-9 ? m / x.volume_m3 : null;
          if (TANK_SCH.product === 'all' && !(m > 1e-9)) return '';
          const f = concFmt(cc, p, d.mud_kgm3);
          return `<tr><td>${esc(p.name)}</td><td class="num" title="${esc(f.title)}">${esc(f.text)}</td><td class="muted">${esc(concUnitLabel(p.conc_unit))}</td></tr>`;
        }).join('') || '<tr><td class="muted">No product</td></tr>'}</table>`;
    return `<div class="tk-card ${role}${l.status === 'Out of service' ? ' oos' : ''}" data-tank="${esc(l.key)}">
      <div class="tk-head"><b>${esc(l.name)}</b>${l.code && l.kind !== 'hole' ? ` <span class="muted small">${esc(l.code)}</span>` : ''}${l.equalized ? ` <span class="tag" title="${esc(l.members.map((m) => m.name).join(' + '))}">equalized</span>` : ''}</div>
      <div class="tk-sub"><span class="tk-badge ${role}">${role === 'hole' ? 'Hole' : role === 'active' ? 'Active' : 'Reserve'}</span>${changed ? `<span class="tag" title="Status changed on this report">was ${l.system_before === 'active' ? 'Active' : 'Reserve'}</span>` : ''}${l.pit_type ? ` <span class="muted small">${esc(l.pit_type)} pit</span>` : ''}${l.status === 'Out of service' ? ' <span class="tag">out of service</span>' : ''}</div>
      <div class="tk-body">${tankSvg(l, role)}<div class="tk-fig">
        <div class="tk-v">${esc(vol(l.closing_m3))}</div>
        <div class="muted small">${l.capacity_m3 > 0 ? `of ${esc(vol(l.capacity_m3))}` : l.kind === 'hole' ? (l.calculated ? 'calculated' : '') : 'no capacity set'}</div>
        ${pct === null || pct === undefined ? '' : `<div class="tk-pct ${lvl}">${pct.toFixed(0)} % full</div>`}
        <div class="muted small">${Math.abs(delta) < 5e-7 ? 'no change today' : `${delta > 0 ? '+' : '−'}${esc(vol(Math.abs(delta)))} today`}</div>
      </div></div>
      <div class="tk-cbox">${conc}</div></div>`;
  };
  const locs = c.tanks || c.locations;
  const act = locs.filter((l) => l.kind !== 'hole' && l.system !== 'reserve');
  const hole = locs.filter((l) => l.kind === 'hole');
  const res = locs.filter((l) => l.kind !== 'hole' && l.system === 'reserve');
  const sum = (xs) => xs.reduce((a, l) => a + (Number(l.closing_m3) || 0), 0);
  el.innerHTML = `<div class="toolbar tk-tools"><div class="field"><label>Product concentration</label><select id="tkProd">
      <option value="all" ${TANK_SCH.product === 'all' ? 'selected' : ''}>All products in each tank</option>
      ${prods.map((p) => `<option value="${p.product_id}" ${String(TANK_SCH.product) === String(p.product_id) ? 'selected' : ''}>${esc(p.name)} (${esc(concUnitLabel(p.conc_unit))})</option>`).join('')}</select></div>
    <div class="tk-legend"><span><i style="background:var(--tk-active)"></i>Active system</span><span><i style="background:var(--tk-reserve)"></i>Reserve</span><span><i style="background:var(--tk-hole)"></i>Hole</span><span><i style="background:var(--danger)"></i>Over capacity</span><span class="muted small">Fill: closing volume ÷ capacity · concentration: mass ÷ volume of the tank (15.0)</span></div></div>
    <div class="tk-group"><div class="tk-gh">Active system <span class="muted small">${esc(vol(sum(act) + sum(hole)))} circulating (pits ${esc(vol(sum(act)))}, hole ${esc(vol(sum(hole)))})</span></div>
      <div class="tk-row">${[...act, ...hole].map(card).join('') || '<div class="muted">No Active tank.</div>'}</div></div>
    <div class="tk-group"><div class="tk-gh">Reserve <span class="muted small">${esc(vol(sum(res)))}</span></div>
      <div class="tk-row">${res.map(card).join('') || '<div class="muted">No Reserve tank.</div>'}</div></div>`;
  const sel = $('#tkProd', el);
  if (sel) sel.addEventListener('change', (e) => { e.stopPropagation(); TANK_SCH.product = sel.value; tankSchematic(el, c, d, err); });
  if (sel) sel.addEventListener('input', (e) => e.stopPropagation());
}
