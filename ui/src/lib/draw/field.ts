// Field pictures of the PCB & EMI page: a banded logarithmic colour map (as a raster image inside
// the SVG) with the board, the inductor and the victim loop drawn on top. Values come from the
// engine; nothing is computed here but colours and positions.

import type { Palette } from '../chart';
import type { FieldGrid, FieldResult, FieldSetup } from '../types';
import { MONO, esc, n, svgRoot, type Drawing } from './svg';

export type Quantity = 'b' | 'bz';

/** Dark violet to light yellow, even steps in lightness. */
const RAMP = ['#0b0724', '#2b0b57', '#560f6d', '#7e2070', '#a62d60', '#cb4149', '#e65f2c', '#f58a14', '#f9b931', '#f3e87a'];
const BANDS = 4; // per decade

function rgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [v >> 16, (v >> 8) & 255, v & 255];
}
const STOPS = RAMP.map(rgb);

/** Colour at 0..1. */
function ramp(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t)) * (STOPS.length - 1);
  const i = Math.min(STOPS.length - 2, Math.floor(x));
  const f = x - i;
  return [0, 1, 2].map((c) => Math.round(STOPS[i][c] + (STOPS[i + 1][c] - STOPS[i][c]) * f)) as [number, number, number];
}

/** Field in uT with a readable unit. */
export function tesla(ut: number): string {
  if (!Number.isFinite(ut)) return '-';
  const [v, u] = ut >= 1000 ? [ut / 1000, 'mT'] : ut >= 1 ? [ut, 'µT'] : [ut * 1000, 'nT'];
  return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${u}`;
}

/** Bilinear value of a grid at a position in mm (log interpolation), NaN outside. */
export function sample(g: FieldGrid, v: number[], x: number, y: number): number {
  const u = Math.min(g.nx - 1, Math.max(0, (x - g.x0_mm) / g.dx_mm));
  const w = Math.min(g.ny - 1, Math.max(0, (y - g.y0_mm) / g.dy_mm));
  if (Math.abs((x - g.x0_mm) / g.dx_mm - u) > 0.51 || Math.abs((y - g.y0_mm) / g.dy_mm - w) > 0.51) return NaN;
  const i = Math.min(g.nx - 2, Math.floor(u));
  const j = Math.min(g.ny - 2, Math.floor(w));
  const [a, b] = [u - i, w - j];
  const l = (p: number, q: number) => Math.log(Math.max(1e-9, v[q * g.nx + p]));
  return Math.exp((l(i, j) * (1 - a) + l(i + 1, j) * a) * (1 - b) + (l(i, j + 1) * (1 - a) + l(i + 1, j + 1) * a) * b);
}

const cache = new WeakMap<number[], { key: string; url: string }>();

function raster(g: FieldGrid, v: number[], lo: number, hi: number): string {
  const key = `${lo}|${hi}`;
  const hit = cache.get(v);
  if (hit?.key === key) return hit.url;
  const k = 5;
  const c = document.createElement('canvas');
  c.width = g.nx * k;
  c.height = g.ny * k;
  const ctx = c.getContext('2d');
  if (!ctx) return '';
  const img = ctx.createImageData(c.width, c.height);
  const decades = Math.log10(hi / lo);
  const steps = Math.round(decades * BANDS);
  for (let py = 0; py < c.height; py++) {
    const y = g.y0_mm + ((c.height - py - 0.5) / k - 0.5) * g.dy_mm;
    for (let px = 0; px < c.width; px++) {
      const x = g.x0_mm + ((px + 0.5) / k - 0.5) * g.dx_mm;
      const t = Math.log10(sample(g, v, x, y) / lo) / decades;
      const [r, gg, b] = ramp((Math.floor(Math.min(0.9999, Math.max(0, t)) * steps) + 0.5) / steps);
      const o = 4 * (py * c.width + px);
      img.data[o] = r;
      img.data[o + 1] = gg;
      img.data[o + 2] = b;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = c.toDataURL('image/png');
  cache.set(v, { key, url });
  return url;
}

/** Position of the plot inside a drawing, for the pointer. */
export interface Frame {
  left: number;
  top: number;
  k: number;
  x0: number;
  y1: number;
  w: number;
  h: number;
}

const LEFT = 44;
const RIGHT = 74;
const TOP = 10;
const BOTTOM = 40;
const DRAW_W = 760;

export function frameOf(g: FieldGrid): Frame {
  const wmm = g.nx * g.dx_mm;
  const hmm = g.ny * g.dy_mm;
  const k = Math.min((DRAW_W - LEFT - RIGHT) / wmm, 620 / hmm);
  return { left: LEFT, top: TOP, k, x0: g.x0_mm - g.dx_mm / 2, y1: g.y0_mm + hmm - g.dy_mm / 2, w: wmm * k, h: hmm * k };
}

function step(mm: number): number {
  const s = mm / 6;
  const p = Math.pow(10, Math.floor(Math.log10(s)));
  return [1, 2, 5, 10].map((q) => q * p).find((q) => q >= s) ?? 10 * p;
}

function picture(g: FieldGrid, q: Quantity, lo: number, hi: number, p: Palette, yName: string, over: string, label: string): Drawing {
  const f = frameOf(g);
  const v = q === 'b' ? g.b_ut : g.bz_ut;
  const X = (mm: number) => f.left + (mm - f.x0) * f.k;
  const Y = (mm: number) => f.top + (f.y1 - mm) * f.k;
  const w = f.left + f.w + RIGHT;
  const h = f.top + f.h + BOTTOM;
  let s = `<image x="${n(f.left)}" y="${n(f.top)}" width="${n(f.w)}" height="${n(f.h)}" preserveAspectRatio="none" href="${raster(g, v, lo, hi)}"/>`;
  s += `<defs><clipPath id="ff"><rect x="${n(f.left)}" y="${n(f.top)}" width="${n(f.w)}" height="${n(f.h)}"/></clipPath></defs><g clip-path="url(#ff)">${over}</g>`;
  s += `<rect x="${n(f.left)}" y="${n(f.top)}" width="${n(f.w)}" height="${n(f.h)}" fill="none" stroke="${p.axis}"/>`;
  const num = (x: number, y: number, t: string, a: string) =>
    `<text x="${n(x)}" y="${n(y)}" text-anchor="${a}" font-family="${MONO}" font-size="11" fill="${p.muted}">${esc(t)}</text>`;
  const x1 = f.x0 + f.w / f.k;
  const y0 = f.y1 - f.h / f.k;
  const sx = step(f.w / f.k);
  for (let t = Math.ceil(f.x0 / sx - 1e-6) * sx; t <= x1 + 1e-6; t += sx) s += num(X(t), f.top + f.h + 15, String(+t.toFixed(2)), 'middle');
  for (let t = Math.ceil(y0 / sx - 1e-6) * sx; t <= f.y1 + 1e-6; t += sx) s += num(f.left - 6, Y(t) + 4, String(+t.toFixed(2)), 'end');
  s += `<text x="${n(f.left + f.w / 2)}" y="${n(h - 6)}" text-anchor="middle" fill="${p.muted}">x [mm]</text>`;
  s += `<text transform="translate(12 ${n(f.top + f.h / 2)}) rotate(-90)" text-anchor="middle" fill="${p.muted}">${esc(yName)}</text>`;
  // Colour scale, one step per band.
  const dec = Math.round(Math.log10(hi / lo));
  const steps = dec * BANDS;
  const bx = f.left + f.w + 12;
  const bh = f.h / steps;
  for (let i = 0; i < steps; i++) {
    const [r, gg, b] = ramp((i + 0.5) / steps);
    s += `<rect x="${n(bx)}" y="${n(f.top + f.h - (i + 1) * bh)}" width="12" height="${n(bh + 0.5)}" fill="rgb(${r},${gg},${b})"/>`;
  }
  for (let d = 0; d <= dec; d++) {
    const val = lo * Math.pow(10, d);
    const y = f.top + f.h - (f.h * d) / dec;
    const t = val >= 1000 ? `${val / 1000} mT` : `${+val.toPrecision(3)} µT`;
    s += num(bx + 16, Math.min(f.top + f.h, Math.max(f.top + 9, y + 4)), t, 'start');
  }
  return { svg: svgRoot(w, h, s, p, label), w, h };
}

/** Light line with a dark edge: readable on every colour of the map. */
function line(d: string, w = 1.6, dash = ''): string {
  const da = dash ? ` stroke-dasharray="${dash}"` : '';
  return `<path d="${d}" fill="none" stroke="#000" stroke-opacity="0.55" stroke-width="${w + 2}"/><path d="${d}" fill="none" stroke="#fff" stroke-width="${w}"${da}/>`;
}
function tag(x: number, y: number, t: string, anchor = 'middle'): string {
  const a = `x="${n(x)}" y="${n(y)}" text-anchor="${anchor}" font-size="12" font-weight="600"`;
  return `<text ${a} fill="none" stroke="#000" stroke-opacity="0.7" stroke-width="3.5" stroke-linejoin="round">${esc(t)}</text><text ${a} fill="#fff">${esc(t)}</text>`;
}
const ring = (x: number, y: number, r: number) => `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`;
const box = (x: number, y: number, w: number, h: number) => `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`;

/** Board from above. `s` is the setup on screen, which can be ahead of the result `r`. */
export function drawBoard(r: FieldResult, s: FieldSetup, q: Quantity, p: Palette): Drawing {
  const g = r.board;
  const f = frameOf(g);
  const X = (mm: number) => f.left + (mm - f.x0) * f.k;
  const Y = (mm: number) => f.top + (f.y1 - mm) * f.k;
  const o = r.outline;
  const k = f.k;
  const [cx, cy] = [X(s.x_mm), Y(s.y_mm)];
  let over = '';
  if (s.plane && s.keepout) {
    const m = s.keepout_mm;
    const wd = o.wound_od_mm + 2 * m;
    const ht = o.wound_ht_mm + 2 * m;
    const d = s.mount === 'flat' ? ring(cx, cy, (wd / 2) * k) : box(cx - (wd / 2) * k, cy - (ht / 2) * k, wd * k, ht * k);
    over += `<g transform="rotate(${n(-s.rot_deg)} ${n(cx)} ${n(cy)})">${line(d, 1, '3 3')}</g>`;
  }
  let body: string;
  if (s.mount === 'flat') {
    const R = (o.wound_od_mm / 2) * k;
    const ri = (o.wound_id_mm / 2) * k;
    const a = ((s.gap_deg / 2) * Math.PI) / 180;
    const ray = (sg: number) => `M${n(cx + ri * Math.cos(a))} ${n(cy + sg * ri * Math.sin(a))}L${n(cx + R * Math.cos(a))} ${n(cy + sg * R * Math.sin(a))}`;
    body = line(ring(cx, cy, R)) + line(ring(cx, cy, ri), 1.2) + line(ray(1) + ray(-1), 1.2);
  } else {
    body = line(box(cx - (o.wound_od_mm / 2) * k, cy - (o.wound_ht_mm / 2) * k, o.wound_od_mm * k, o.wound_ht_mm * k));
  }
  over += `<g transform="rotate(${n(-s.rot_deg)} ${n(cx)} ${n(cy)})">${body}</g>`;
  over += tag(cx, cy + 4, 'L');
  const v = s.victim;
  over += line(box(X(v.x_mm - v.w_mm / 2), Y(v.y_mm + v.h_mm / 2), v.w_mm * k, v.h_mm * k), 1.8);
  over += tag(X(v.x_mm), Y(v.y_mm + v.h_mm / 2) - 6, 'Victim loop');
  const label = `${q === 'b' ? 'Peak |B|' : 'Peak |Bz|'} at fsw over the board, ${s.map_z_mm} mm above it`;
  return picture(g, q, 1, 1000, p, 'y [mm]', over, label);
}

/** Vertical section through the inductor centre along x. */
export function drawSection(r: FieldResult, s: FieldSetup, p: Palette): Drawing {
  const g = r.section;
  const f = frameOf(g);
  const X = (mm: number) => f.left + (mm - f.x0) * f.k;
  const Y = (mm: number) => f.top + (f.y1 - mm) * f.k;
  const o = r.outline;
  const k = f.k;
  const cx = X(s.x_mm);
  const cy = Y(o.zc_mm);
  const [ro, ri, ht] = [(o.od_mm / 2) * k, (o.id_mm / 2) * k, o.ht_mm * k];
  let over = '';
  if (s.mount === 'flat') {
    over += line(box(cx - ro, cy - ht / 2, ro - ri, ht) + box(cx + ri, cy - ht / 2, ro - ri, ht), 1.4);
  } else {
    // Cut of the standing ring at its angle to the section plane.
    const a = (s.rot_deg * Math.PI) / 180;
    const c = Math.max(1e-3, Math.abs(Math.cos(a)));
    const half = Math.min(4000, ht / 2 / Math.max(1e-3, Math.abs(Math.sin(a))));
    const ell = (rr: number) => `M${n(cx - rr / c)} ${n(cy)}a${n(rr / c)} ${n(rr)} 0 1 0 ${n((2 * rr) / c)} 0a${n(rr / c)} ${n(rr)} 0 1 0 ${n((-2 * rr) / c)} 0Z`;
    over += `<defs><clipPath id="cut"><rect x="${n(cx - half)}" y="${n(cy - ro - 4)}" width="${n(2 * half)}" height="${n(2 * ro + 8)}"/></clipPath></defs><g clip-path="url(#cut)">${line(ell(ro) + ell(ri), 1.4)}</g>`;
    if (half < ro / c) {
      const z = (rr: number) => Math.sqrt(Math.max(0, rr * rr - half * half * c * c));
      const edge = (sg: number) => `M${n(cx + sg * half)} ${n(cy - z(ro))}V${n(cy - z(ri))}M${n(cx + sg * half)} ${n(cy + z(ri))}V${n(cy + z(ro))}`;
      over += line(edge(1) + edge(-1), 1.4);
    }
  }
  over += line(`M${n(X(0))} ${n(Y(0))}H${n(X(s.board_w_mm))}`, 1.4);
  if (s.plane) over += line(`M${n(X(0))} ${n(Y(-s.plane_depth_mm) + 3)}H${n(X(s.board_w_mm))}`, 1.4, '7 3');
  over += tag(f.left + 8, Y(0) - 6, 'Board', 'start');
  return picture(g, 'b', 1, 1e5, p, 'Height [mm]', over, `Peak |B| at fsw in the vertical section at y = ${s.y_mm} mm`);
}
