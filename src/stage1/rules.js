'use strict';
// Shared data rules used by imports, module saves and the validation engine.

const isNum = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

// Checks a list of depth intervals for missing depths, inverted intervals, overlaps and gaps.
// Returns issues: { severity: 'error'|'warning', message, index }.
const metres = (v) => `${round(v)} m`;

// depth: formats a depth in metres for messages (pass the well's display unit).
function checkIntervals(rows, { top, base, label, name = (r, i) => `row ${i + 1}`, tolerance = 0.01, allowGaps = true, depth = metres }) {
  const issues = [];
  const list = rows.map((r, i) => ({ r, i })).filter(({ r }) => isNum(r[top]));
  rows.forEach((r, i) => {
    if (!isNum(r[top])) issues.push({ severity: 'error', index: i, message: `${label} ${name(r, i)}: start depth is missing.` });
    if (isNum(r[top]) && isNum(r[base]) && Number(r[base]) <= Number(r[top])) {
      issues.push({ severity: 'error', index: i, message: `${label} ${name(r, i)}: end depth must be deeper than start depth.` });
    }
    if (isNum(r[top]) && Number(r[top]) < 0) issues.push({ severity: 'error', index: i, message: `${label} ${name(r, i)}: depth cannot be negative.` });
  });
  list.sort((a, b) => Number(a.r[top]) - Number(b.r[top]));
  for (let k = 1; k < list.length; k++) {
    const prev = list[k - 1]; const cur = list[k];
    if (!isNum(prev.r[base])) continue;
    const pb = Number(prev.r[base]); const ct = Number(cur.r[top]);
    if (ct < pb - tolerance) {
      issues.push({ severity: 'error', index: cur.i, message: `${label} ${name(cur.r, cur.i)} overlaps ${name(prev.r, prev.i)} (starts at ${depth(ct)}, previous ends at ${depth(pb)}).` });
    } else if (ct > pb + tolerance) {
      issues.push({ severity: allowGaps ? 'warning' : 'error', index: cur.i, message: `Gap between ${name(prev.r, prev.i)} and ${name(cur.r, cur.i)}: ${depth(pb)} to ${depth(ct)} is not covered.` });
    }
  }
  return issues;
}
const round = (v) => Math.round(v * 100) / 100;

// Survey station checks: MD strictly increasing, inclination 0–180, azimuth 0–360, no duplicate stations.
function checkSurvey(stations, { depth = metres } = {}) {
  const issues = [];
  const seen = new Map();
  stations.forEach((s, i) => {
    const tag = `Station ${i + 1}${isNum(s.md_m) ? ` (MD ${depth(Number(s.md_m))})` : ''}`;
    if (!isNum(s.md_m)) issues.push({ severity: 'error', index: i, message: `${tag}: MD is missing.` });
    if (!isNum(s.inc_deg)) issues.push({ severity: 'error', index: i, message: `${tag}: inclination is missing.` });
    else if (Number(s.inc_deg) < 0 || Number(s.inc_deg) > 180) issues.push({ severity: 'error', index: i, message: `${tag}: inclination ${s.inc_deg}° is outside 0–180°.` });
    if (!isNum(s.azi_deg)) issues.push({ severity: 'error', index: i, message: `${tag}: azimuth is missing.` });
    else if (Number(s.azi_deg) < 0 || Number(s.azi_deg) >= 360.0001) issues.push({ severity: 'error', index: i, message: `${tag}: azimuth ${s.azi_deg}° is outside 0–360°.` });
    if (isNum(s.md_m)) {
      const key = round(Number(s.md_m));
      if (seen.has(key)) issues.push({ severity: 'error', index: i, message: `${tag}: duplicate station, same MD as station ${seen.get(key) + 1}.` });
      else seen.set(key, i);
      if (i > 0 && isNum(stations[i - 1].md_m) && Number(s.md_m) < Number(stations[i - 1].md_m)) {
        issues.push({ severity: 'error', index: i, message: `${tag}: MD is shallower than the previous station; stations must be in increasing MD order.` });
      }
    }
    if (isNum(s.tvd_m) && isNum(s.md_m) && Number(s.tvd_m) > Number(s.md_m) + 0.01) issues.push({ severity: 'error', index: i, message: `${tag}: TVD is greater than MD.` });
  });
  return issues;
}

module.exports = { checkIntervals, checkSurvey, isNum };
