// Draws the setup wizard artwork (no dependencies): run with node build/installer/make-art.js
// Writes dmr.ico (setup, shortcuts and uninstall icon), wizard.bmp (164x314 welcome/finish
// side panel) and header.bmp (150x57 page header) next to this script.
'use strict';
const fs = require('fs');
const path = require('path');

const NAVY = [11, 46, 79];
const TEAL = [14, 124, 134];
const MUD = [139, 90, 43];
const MUD_D = [101, 62, 27];
const WHITE = [255, 255, 255];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const clamp = (v) => Math.max(0, Math.min(1, v));

// Drop shape in unit space: tip at (0,-1), round bottom centred at (0,0.32), radius 0.62.
function inDrop(x, y) {
  const cy = 0.32, r = 0.62, tip = -1;
  if (x * x + (y - cy) * (y - cy) <= r * r) return true;
  if (y < tip || y > cy) return false;
  // Sides run from the tip tangent to the circle.
  const d = cy - tip, s = r / Math.sqrt(d * d - r * r); // tangent slope (half-width per unit y)
  const ty = cy - (r * r) / d; // y where the tangent touches the circle
  if (y > ty) return false;
  return Math.abs(x) <= (y - tip) * s;
}
function inRound(x, y, w, h, rad) { // rounded rectangle centred at 0
  const ax = Math.abs(x) - (w / 2 - rad), ay = Math.abs(y) - (h / 2 - rad);
  if (ax <= 0 || ay <= 0) return Math.abs(x) <= w / 2 && Math.abs(y) <= h / 2;
  return ax * ax + ay * ay <= rad * rad;
}

// The logo: white drop, the lower part filled with mud, a wave on the mud surface.
function logo(u, v) { // u,v in [-1,1]; returns [rgb, alpha] or null
  const x = u * 1.15, y = v * 1.05 + 0.08;
  if (!inDrop(x, y)) return null;
  const rim = 0.11;
  const inner = inDrop(x / (1 - rim), (y - 0.04) / (1 - rim));
  if (!inner) return [WHITE, 1];
  const level = 0.12 + 0.06 * Math.sin(x * 7);
  if (y > level) return [mix(MUD, MUD_D, clamp((y - level) / 0.8)), 1];
  return [mix([230, 244, 246], WHITE, clamp((y + 1) / 1.2)), 1];
}

function render(w, h, paint, ss = 4) {
  const px = new Float64Array(w * h * 4);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
      const c = paint(i + (sx + 0.5) / ss, j + (sy + 0.5) / ss);
      if (c) { r += c[0][0] * c[1]; g += c[0][1] * c[1]; b += c[0][2] * c[1]; a += c[1]; }
    }
    const n = ss * ss, k = (j * w + i) * 4;
    px[k] = a ? r / a : 0; px[k + 1] = a ? g / a : 0; px[k + 2] = a ? b / a : 0; px[k + 3] = a / n;
  }
  return px;
}

// 24-bit BMP (bottom-up), alpha flattened onto `bg`.
function bmp24(w, h, px, bg) {
  const row = Math.ceil((w * 3) / 4) * 4, size = 54 + row * h, buf = Buffer.alloc(size);
  buf.write('BM', 0); buf.writeUInt32LE(size, 2); buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14); buf.writeInt32LE(w, 18); buf.writeInt32LE(h, 22);
  buf.writeUInt16LE(1, 26); buf.writeUInt16LE(24, 28); buf.writeUInt32LE(row * h, 34);
  buf.writeInt32LE(2835, 38); buf.writeInt32LE(2835, 42);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const k = (j * w + i) * 4, a = px[k + 3], o = 54 + (h - 1 - j) * row + i * 3;
    const c = [0, 1, 2].map((q) => Math.round(px[k + q] * a + bg[q] * (1 - a)));
    buf[o] = c[2]; buf[o + 1] = c[1]; buf[o + 2] = c[0];
  }
  return buf;
}

// 32-bit BGRA DIB for an .ico entry.
function icoDib(s, px) {
  const mask = Math.ceil(s / 32) * 4 * s, buf = Buffer.alloc(40 + s * s * 4 + mask);
  buf.writeUInt32LE(40, 0); buf.writeInt32LE(s, 4); buf.writeInt32LE(s * 2, 8);
  buf.writeUInt16LE(1, 12); buf.writeUInt16LE(32, 14); buf.writeUInt32LE(s * s * 4 + mask, 20);
  for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
    const k = (j * s + i) * 4, o = 40 + ((s - 1 - j) * s + i) * 4;
    buf[o] = Math.round(px[k + 2]); buf[o + 1] = Math.round(px[k + 1]); buf[o + 2] = Math.round(px[k]); buf[o + 3] = Math.round(px[k + 3] * 255);
  }
  return buf;
}

function iconPaint(s) {
  return (x, y) => {
    const u = (x / s) * 2 - 1, v = (y / s) * 2 - 1;
    if (!inRound(u, v, 1.92, 1.92, 0.42)) return null;
    const l = logo(u / 0.72, v / 0.72);
    if (l) return l;
    return [mix(TEAL, NAVY, clamp((v + 1) / 2 * 0.9 + (u + 1) / 8)), 1];
  };
}

const out = (f) => path.join(__dirname, f);

// Icon with 16, 24, 32, 48, 64 and 256 px images.
const sizes = [16, 24, 32, 48, 64, 256];
const dibs = sizes.map((s) => icoDib(s, render(s, s, iconPaint(s), s <= 32 ? 8 : 4)));
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let off = head.length;
sizes.forEach((s, n) => {
  const e = 6 + 16 * n;
  head[e] = s === 256 ? 0 : s; head[e + 1] = s === 256 ? 0 : s;
  head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(dibs[n].length, e + 8); head.writeUInt32LE(off, e + 12); off += dibs[n].length;
});
fs.writeFileSync(out('dmr.ico'), Buffer.concat([head, ...dibs]));

// Welcome / finish side panel, 164 x 314: navy to teal, logo, layered "formation" bands.
const W = 164, H = 314;
fs.writeFileSync(out('wizard.bmp'), bmp24(W, H, render(W, H, (x, y) => {
  const lx = (x - W / 2) / 46, ly = (y - 112) / 46;
  const l = Math.abs(lx) <= 1 && Math.abs(ly) <= 1 ? logo(lx, ly) : null;
  if (l) return l;
  const glow = Math.hypot(x - W / 2, y - 112) < 62 ? 0.10 : 0;
  let c = mix(NAVY, TEAL, clamp(y / H));
  c = mix(c, WHITE, glow);
  // Bands near the bottom.
  for (let b = 0; b < 3; b++) {
    const base = 236 + b * 22 + 5 * Math.sin(x / 19 + b * 1.7);
    if (y > base) c = mix(c, b === 2 ? MUD : WHITE, b === 2 ? 0.55 : 0.07);
  }
  return [c, 1];
}), WHITE));

// Page header, 150 x 57, white with the logo on the right.
const HW = 150, HH = 57;
fs.writeFileSync(out('header.bmp'), bmp24(HW, HH, render(HW, HH, (x, y) => {
  const S = 46, ox = x - (124 - S / 2), oy = y - (28.5 - S / 2);
  const l = ox >= 0 && oy >= 0 && ox <= S && oy <= S ? iconPaint(S)(ox, oy) : null;
  return l || [WHITE, 1];
}), WHITE));
console.log('wrote dmr.ico, wizard.bmp, header.bmp');
