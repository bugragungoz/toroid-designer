// Core preview: a to-scale drawing of the selected toroid and its winding.
//
// Views: top view (axis view) with every pass of the winding placed from the engine's
// `winding_layout`, side view of the core stack with the nominal dimensions, section A-A through
// the core wall (winding build) and a legend. Pure functions: the engine supplies every number;
// this module only does drawing geometry (mm to px, angles), colours and layout.
//
// Conventions: screen coordinates (y down), angles in radians, 0 at 3 o'clock and clockwise on
// screen. The leads leave at 12 o'clock, the section plane A-A runs through 3 o'clock and the side
// view looks from 6 o'clock. The top view and the section are drawn on the coated limits (ID min,
// OD max, HT max), which is where the engine places the winding; the side view and the dimension
// values carry the nominal size.
//
// Portability: the same string is shown in the app, exported as SVG / PNG, embedded in the HTML
// report and opened in Word or MuPDF. Hence presentation attributes only, an explicit font-family
// on every text (MuPDF does not inherit it), dashes drawn as separate segments (MuPDF ignores
// stroke-dasharray), hex colours only (no rgba()), no tspan runs, no ids, gradients or filters.

import type { Palette } from '../chart';
import type { CoreShape, Material, WindingLayer, WindingLayout } from '../types';
import { fx } from '../format';
import { esc, n, MONO, svgRoot, type Drawing } from './svg';

export interface CoreDrawInput {
  core: CoreShape;
  material: Material;
  layout: WindingLayout;
  stack: number;
  /** Extra legend lines, e.g. ['L0 33.4 µH', 'Rdc 21.3 mΩ']. Escaped. */
  caption?: string[];
}

export interface CoreDrawOptions {
  /** 'full' (default): top view, side view, section A-A, dimensions and legend.
   *  'compact': top view and one line of winding facts (sidebar, tables). */
  variant?: 'full' | 'compact';
  /** Natural width in px. Defaults: full 75 em (900 px with the 12 px screen font), compact 20 em
   *  (240 px). Text keeps its size and the layout adapts, so pass the width the drawing is shown
   *  at for the sharpest result (full reflows below 70 em and below 44 em). */
  width?: number;
}

/** Paint of a core: body colour, top-face colour and the legend text. */
export interface CoreFinish {
  /** Body colour (first colour of the catalog code). */
  body: string;
  /** Top face colour (second colour; the body colour when it is Clear). */
  face: string;
  /** Legend text: 'Yellow/White', 'Parylene C coated' or the raw code of a user data file. */
  label: string;
  /** T14, T16 and T20 Micrometals cores: Parylene C, no colour code. */
  parylene: boolean;
  /** Second colour is Clear: no face paint, the face shows the body colour. */
  clear: boolean;
}

// ---------------------------------------------------------------------------------------------
// Colours

/** Paint colours for the catalog colour names (screen and print). */
const PAINT = new Map<string, string>([
  ['red', '#c0392b'],
  ['yellow', '#e2b93b'],
  ['black', '#1d1b1a'],
  ['green', '#2e8b57'],
  ['gray', '#8c8984'],
  ['grey', '#8c8984'],
  ['blue', '#2f5fa8'],
  ['white', '#f1efe8'],
]);
/** Parylene C coated small cores (no colour code): neutral dark grey. */
const PARYLENE = '#4a4744';
/** Colour code missing or not recognised: neutral grey. */
const NEUTRAL = '#7f7a74';
/** Micrometals sizes coated with Parylene C (catalog p.3, Finish). */
const PARYLENE_SIZES = new Set([14, 16, 20]);

/** Copper wire: body, darker edge, highlight, and the shadow side in the side view. */
const CU = '#c8772f';
const CU_EDGE = '#8a4b17';
const CU_HI = '#f3b47c';
const CU_DARK = '#4a2408';

/** Hex colour of a catalog paint name ('Yellow' -> '#e2b93b'); null for Clear and unknown names. */
export function paintColor(name: string): string | null {
  return PAINT.get(String(name ?? '').trim().toLowerCase()) ?? null;
}

/** Toroid size number from the shape or the part id ('T90' / 'T90-26' -> 90). */
function sizeOf(core: CoreShape): number | null {
  for (const v of [core?.shape, core?.id]) {
    const m = /^T\s*(\d+)/i.exec(String(v ?? '').trim());
    if (m) return Number(m[1]);
  }
  return null;
}

function capital(w: string): string {
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}

/** Finish of a core from the catalog colour code: the first colour on the body, the second on the
 *  top face (the catalog does not say which surface carries which colour: by convention). T14, T16
 *  and T20 Micrometals cores are Parylene C coated without a colour code. Codes that are empty or
 *  not recognised fall back to a neutral grey with the raw text as the label. */
export function coreFinish(core: CoreShape, material: Material): CoreFinish {
  const size = sizeOf(core);
  const micrometals = /micrometals/i.test(String(material?.vendor ?? ''));
  if (micrometals && size !== null && PARYLENE_SIZES.has(size)) {
    return { body: PARYLENE, face: PARYLENE, label: 'Parylene C coated', parylene: true, clear: false };
  }
  const raw = String(material?.color_code ?? '').trim();
  const parts = raw
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 1 || parts.length === 2) {
    const body = paintColor(parts[0]);
    const clear = parts.length === 2 && parts[1].toLowerCase() === 'clear';
    const face = parts.length === 1 || clear ? body : paintColor(parts[1]);
    if (body && face) return { body, face, label: parts.map(capital).join('/'), parylene: false, clear };
  }
  return { body: NEUTRAL, face: NEUTRAL, label: raw || 'No colour code', parylene: false, clear: false };
}

function rgb(c: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  const v = m ? parseInt(m[1], 16) : 0x808080;
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function hex([r, g, b]: [number, number, number]): string {
  const h = (x: number) => Math.round(clamp(x, 0, 255)).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** Mix of two hex colours, t = 0 gives a. Only for this module's own colours (paint, copper). */
function mix(a: string, b: string, t: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return hex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

/** Relative luminance 0..1 (enough to pick a contrasting hatch colour). */
function luma(c: string): number {
  const [r, g, b] = rgb(c);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

// ---------------------------------------------------------------------------------------------
// Small helpers

const TAU = Math.PI * 2;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function num(v: unknown, d = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

/** Positive angle in [0, 2 pi). */
function wrapAngle(a: number): number {
  return ((a % TAU) + TAU) % TAU;
}

/** Wire size in mm: 2 decimals, a third one only when it carries information (0.315). */
function mm(v: number): string {
  const s = fx(v, 3);
  return /\.\d\d0$/.test(s) ? s.slice(0, -1) : s;
}

function plural(k: number, one: string, many: string): string {
  return `${k} ${k === 1 ? one : many}`;
}

/** Approximate advance width of a text run in px (Geist / Arial metrics, mono 0.6 em). Errs on
 *  the wide side so that estimated layouts do not overlap. */
function textW(s: string, size: number, mono = false): number {
  if (mono) return [...s].length * 0.6 * size;
  let w = 0;
  for (const ch of s) {
    if (ch === ' ') w += 0.28;
    else if ('.,:;|!il\'()[]Ijft'.includes(ch)) w += 0.31;
    else if ('mwMW%@'.includes(ch)) w += 0.86;
    else if (ch >= 'A' && ch <= 'Z') w += 0.68;
    else if (ch >= '0' && ch <= '9') w += 0.58;
    else w += 0.55;
  }
  return w * size;
}

/** Shortens a text with an ellipsis to fit a width. */
function fit(s: string, maxW: number, size: number, mono = false): string {
  if (textW(s, size, mono) <= maxW) return s;
  const chars = [...s];
  while (chars.length > 1 && textW(chars.join('') + '…', size, mono) > maxW) chars.pop();
  return chars.join('').trimEnd() + '…';
}

/** Word wrap to a width (estimated metrics); words longer than a line are shortened. */
function wrapText(s: string, maxW: number, size: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of s.split(/\s+/).filter(Boolean)) {
    const t = line ? `${line} ${word}` : word;
    if (line && textW(t, size) > maxW) {
      out.push(line);
      line = word;
    } else line = t;
  }
  if (line) out.push(line);
  return out.map((l) => fit(l, maxW, size));
}

type Attr = Record<string, string | number | null | undefined | false>;

function attrs(a: Attr): string {
  let s = '';
  for (const [k, v] of Object.entries(a)) {
    if (v === null || v === undefined || v === false) continue;
    s += ` ${k}="${typeof v === 'number' ? n(v) : esc(v)}"`;
  }
  return s;
}

function el(tag: string, a: Attr): string {
  return `<${tag}${attrs(a)}/>`;
}

/** Drawing context: palette and base font size. */
interface Ctx {
  p: Palette;
  fs: number;
}

interface TextOpts {
  size?: number;
  mono?: boolean;
  fill?: string;
  weight?: number;
  anchor?: 'start' | 'middle' | 'end';
  /** Rotation in degrees about the text anchor point. */
  rotate?: number;
}

/** One text element with an explicit font (escaped). */
function txt(c: Ctx, x: number, y: number, s: string, o: TextOpts = {}): string {
  const a: Attr = {
    x,
    y,
    'font-family': o.mono ? MONO : c.p.font,
    'font-size': o.size ?? c.fs,
    'font-weight': o.weight ?? null,
    fill: o.fill ?? c.p.fg,
    'text-anchor': o.anchor && o.anchor !== 'start' ? o.anchor : null,
    transform: o.rotate ? `rotate(${n(o.rotate)} ${n(x)} ${n(y)})` : null,
  };
  return `<text${attrs(a)}>${esc(s)}</text>`;
}

/** Path data of a dashed straight line as separate segments (pattern in px: dash, gap, ...). */
function dashPath(x1: number, y1: number, x2: number, y2: number, pattern: number[]): string {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const period = pattern.reduce((a, b) => a + b, 0);
  if (!(len > 0)) return '';
  if (!(period > 0) || pattern.length < 2) return `M${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}`;
  const ux = (x2 - x1) / len;
  const uy = (y2 - y1) / len;
  let d = '';
  let t = 0;
  for (let i = 0; t < len && i < 4000; i++) {
    const seg = pattern[i % pattern.length];
    if (i % 2 === 0) {
      const e = Math.min(len, t + seg);
      d += `M${n(x1 + ux * t)} ${n(y1 + uy * t)}L${n(x1 + ux * e)} ${n(y1 + uy * e)}`;
    }
    t += seg;
  }
  return d;
}

/** Path data of a centre line (long dash, gap, short dash, gap), long dashes at both ends. */
function chainPath(x1: number, y1: number, x2: number, y2: number, long: number, short: number, gap: number): string {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (!(len > 0)) return '';
  const P = long + 2 * gap + short;
  const k = Math.max(1, Math.round((len - long) / P));
  const f = len / (k * P + long);
  const ux = (x2 - x1) / len;
  const uy = (y2 - y1) / len;
  const seg = (a: number, b: number) => `M${n(x1 + ux * a)} ${n(y1 + uy * a)}L${n(x1 + ux * b)} ${n(y1 + uy * b)}`;
  let d = '';
  for (let i = 0; i <= k; i++) {
    const t = i * P * f;
    d += seg(t, t + long * f);
    if (i < k) d += seg(t + (long + gap) * f, t + (long + gap + short) * f);
  }
  return d;
}

/** Path data of a dashed circle as arcs (dash and gap in px along the circumference). */
function dashCircle(cx: number, cy: number, r: number, dash: number, gap: number): string {
  if (!(r > 0)) return '';
  const k = Math.max(6, Math.round((TAU * r) / (dash + gap)));
  const step = TAU / k;
  const on = (step * dash) / (dash + gap);
  let d = '';
  for (let i = 0; i < k; i++) {
    const a0 = -Math.PI / 2 + i * step;
    const a1 = a0 + on;
    d += `M${n(cx + r * Math.cos(a0))} ${n(cy + r * Math.sin(a0))}A${n(r)} ${n(r)} 0 0 1 ${n(cx + r * Math.cos(a1))} ${n(cy + r * Math.sin(a1))}`;
  }
  return d;
}

/** Closed annulus (even-odd) between two radii; a full disc when ri <= 0. */
function annulus(cx: number, cy: number, ro: number, ri: number): string {
  const c = (r: number) =>
    `M${n(cx + r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 1 ${n(cx - r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 1 ${n(cx + r)} ${n(cy)}Z`;
  return ri > 0 ? c(ro) + c(ri) : c(ro);
}

/** Filled arrowhead with the tip at (x, y), pointing along (dx, dy). */
function arrowHead(x: number, y: number, dx: number, dy: number, len: number, color: string): string {
  const l = Math.hypot(dx, dy) || 1;
  const ux = dx / l;
  const uy = dy / l;
  const bx = x - ux * len;
  const by = y - uy * len;
  const hw = len * 0.32;
  return `<path d="M${n(x)} ${n(y)}L${n(bx - uy * hw)} ${n(by + ux * hw)}L${n(bx + uy * hw)} ${n(by - ux * hw)}Z" fill="${esc(color)}"/>`;
}

// ---------------------------------------------------------------------------------------------
// Geometry of the core and the winding (from the engine layout)

interface Geo {
  /** Nominal size of one core [mm]. */
  od: number;
  id: number;
  ht: number;
  /** Coated limits: OD max, ID min (winding diameter), HT max [mm]. */
  odc: number;
  idw: number;
  htc: number;
  /** Overall wire diameter [mm]. */
  o: number;
  stack: number;
  /** Clear hole left by the inner layers [mm]. */
  hole: number;
  turns: number;
  strands: number;
  passes: number;
}

function geoOf(L: WindingLayout, stack: number): Geo | null {
  if (!L || typeof L !== 'object') return null;
  const od = num(L.od_mm);
  const id = num(L.id_mm);
  const ht = num(L.ht_mm);
  if (!(od > 0 && ht > 0 && id >= 0 && id < od)) return null;
  const odc = Math.max(od, num(L.od_coated_max_mm, od));
  let idw = num(L.id_wind_mm, num(L.id_coated_min_mm, id));
  if (!(idw >= 0 && idw < odc)) idw = id;
  const htc = Math.max(ht, num(L.ht_coated_max_mm, ht));
  const strands = Math.max(1, Math.round(num(L.strands, 1)));
  const turns = Math.max(0, Math.round(num(L.turns)));
  return {
    od,
    id,
    ht,
    odc,
    idw,
    htc,
    o: Math.max(0, num(L.overall_mm)),
    stack: clamp(Math.round(stack), 1, 99),
    hole: Math.max(0, num(L.hole_mm)),
    turns,
    strands,
    passes: Math.max(0, Math.round(num(L.passes, turns * strands))),
  };
}

/** Layers that hold conductors, in winding order (layer 1 against the core). */
function usedLayers(L: WindingLayout): WindingLayer[] {
  return (Array.isArray(L?.layers) ? L.layers : [])
    .filter((l) => num(l?.used) > 0 && num(l?.radius_mm) > 0 && num(l?.capacity) > 0)
    .slice()
    .sort((a, b) => num(a.index) - num(b.index));
}

/** One pass: position in the hole (layer, radius r, angle a) and on the outer surface (ring,
 *  radius R, angle b). */
interface Placed {
  layer: number;
  r: number;
  a: number;
  ring: number;
  R: number;
  b: number;
  partial: boolean;
}

interface Wires {
  list: Placed[];
  layers: WindingLayer[];
  /** Passes that found no place inside the hole. */
  leftover: number;
  /** Outer surface rings used (1 = a single layer outside). */
  rings: number;
  /** Centre radius of the first outer ring [mm]. */
  rOut: number;
}

/** Angle where the leads leave (12 o'clock). */
const LEAD = -Math.PI / 2;
/** Arc used by a layer that is not full: leaves a gap at the leads. */
const PART_ARC = (330 / 360) * TAU;

/** Least-squares positions on [lo, hi] closest to the sorted targets `a` with spacing >= d
 *  (pool-adjacent-violators on a - i d, then clipped). Even spread when they cannot fit. */
function spread(a: number[], d: number, lo: number, hi: number): number[] {
  const m = a.length;
  if (!m) return [];
  if ((m - 1) * d > hi - lo) return a.map((_, i) => (m === 1 ? (lo + hi) / 2 : lo + (i * (hi - lo)) / (m - 1)));
  const blocks: { sum: number; cnt: number }[] = [];
  a.forEach((v, i) => {
    blocks.push({ sum: v - i * d, cnt: 1 });
    while (blocks.length > 1) {
      const q = blocks[blocks.length - 1];
      const p = blocks[blocks.length - 2];
      if (p.sum / p.cnt <= q.sum / q.cnt) break;
      p.sum += q.sum;
      p.cnt += q.cnt;
      blocks.pop();
    }
  });
  const yHi = hi - (m - 1) * d;
  const out: number[] = [];
  for (const bl of blocks) for (let j = 0; j < bl.cnt; j++) out.push(clamp(bl.sum / bl.cnt, lo, yHi) + out.length * d);
  return out;
}

/** Places every pass the engine found room for: layer k on its circle (radius from the engine),
 *  the strands of one turn side by side, a full layer evenly over 360 degrees, a partial layer
 *  over about 330 degrees with the gap at the leads. Outside, every pass lies on the outer surface
 *  (a second ring only when the first one is full). */
function placeWires(L: WindingLayout, g: Geo): Wires {
  const o = g.o;
  const layers = usedLayers(L);
  const list: Placed[] = [];
  const rOut = g.odc / 2 + o / 2;
  if (!(o > 0) || !layers.length) return { list, layers, leftover: o > 0 ? g.passes : 0, rings: 0, rOut };
  let p = 0;
  layers.forEach((ly, k) => {
    const cap = Math.max(1, Math.floor(num(ly.capacity, 1)));
    const used = Math.min(Math.floor(num(ly.used)), Math.max(0, g.passes - p));
    const r = num(ly.radius_mm);
    if (used <= 0) return;
    const partial = used < cap;
    const phi = TAU / Math.max(cap, used);
    const arc = partial ? Math.min(TAU, Math.max(PART_ARC, used * phi)) : TAU;
    // Turns: groups of `strands` consecutive passes lie side by side.
    const groups: number[] = [];
    for (let i = 0; i < used; i++) {
      const t = Math.floor((p + i) / g.strands);
      if (i > 0 && t === Math.floor((p + i - 1) / g.strands)) groups[groups.length - 1]++;
      else groups.push(1);
    }
    // Full layer: closed ring with the seam at the leads. Partial layer: the first and the last
    // turn at the ends of the arc (next to the leads), the turns between them evenly spaced.
    const free = groups.length > 1 ? Math.max(0, arc - used * phi) / (groups.length - 1) : 0;
    // A single turn on its own (one partial layer) sits at the leads.
    let cur = groups.length === 1 && partial && k === 0 ? LEAD - (used * phi) / 2 : LEAD + (TAU - arc) / 2;
    for (const size of groups) {
      for (let j = 0; j < size; j++) {
        list.push({ layer: k, r, a: cur + phi / 2, ring: 0, R: rOut, b: 0, partial });
        cur += phi;
      }
      cur += free;
    }
    p += used;
  });
  // Outer surface: the layers go to the first ring while it has room (winding order), then on.
  const capOf = (j: number) => Math.max(1, Math.floor((TAU * (rOut + j * o)) / o));
  let ring = 0;
  let count = 0;
  let start = 0;
  const assign = (end: number) => {
    const size = end - start;
    if (count > 0 && count + size > capOf(ring)) {
      ring++;
      count = 0;
    }
    for (let i = start; i < end; i++) list[i].ring = ring;
    count += size;
  };
  for (let i = 1; i <= list.length; i++) {
    if (i === list.length || list[i].layer !== list[i - 1].layer) {
      assign(i);
      start = i;
    }
  }
  const rings = list.length ? ring + 1 : 0;
  // Passes of each ring in one sweep (not one sweep per ring: large windings have many rings).
  const perRing: { i: number; u: number }[][] = Array.from({ length: rings }, () => []);
  list.forEach((q, i) => perRing[q.ring].push({ i, u: wrapAngle(q.a - LEAD) }));
  for (let j = 0; j < rings; j++) {
    const R = rOut + j * o;
    const d = 2 * Math.asin(Math.min(1, o / (2 * R)));
    const idx = perRing[j].sort((x, y) => x.u - y.u);
    const pos = spread(
      idx.map((x) => x.u),
      d,
      d / 2,
      TAU - d / 2,
    );
    idx.forEach((x, m) => {
      list[x.i].R = R;
      list[x.i].b = LEAD + pos[m];
    });
  }
  return { list, layers, leftover: Math.max(0, g.passes - p), rings, rOut };
}

/** Outer radius of the winding (or the core) seen from the axis [mm]. */
function windExtent(g: Geo, w: Wires): number {
  return w.rings > 0 ? Math.max(g.odc / 2, w.rOut + (w.rings - 1) * g.o + g.o / 2) : g.odc / 2;
}

/** Stroke widths for a wire of w px: dark edge, copper core, highlight (0 = none). */
function cuStyle(w: number): { edge: number; core: number; hi: number } {
  if (w >= 4.5) return { edge: w, core: w - 2 * clamp(0.13 * w, 0.7, 1.6), hi: 0.2 * w };
  if (w >= 1.8) return { edge: w, core: Math.max(w - 1.1, 0.55 * w), hi: 0 };
  return { edge: 0, core: Math.max(w, 0.6), hi: 0 };
}

// ---------------------------------------------------------------------------------------------
// Top view

interface TopOpts {
  full: boolean;
  /** Lead tail length [px]. */
  tail: number;
  /** Box around the axis kept free of centre lines (hole label) [px]. */
  gap?: { w: number; h: number };
}

function topView(c: Ctx, g: Geo, w: Wires, f: CoreFinish, cx: number, cy: number, s: number, t: TopOpts): string {
  const p = c.p;
  const out: string[] = [];
  const ro = (g.odc / 2) * s;
  const ri = (g.idw / 2) * s;
  const ext = windExtent(g, w) * s;

  // Centre lines through the axis, under the core, interrupted at the hole label.
  const cl = Math.max(ro, ext) + (t.full ? 10 : 6);
  const [lg, sh, gp] = t.full ? [14, 2.5, 3] : [9, 1.8, 2.4];
  const gw = t.gap ? t.gap.w / 2 : 0;
  const gh = t.gap ? t.gap.h / 2 : 0;
  const cd = t.gap
    ? chainPath(cx - cl, cy, cx - gw, cy, lg, sh, gp) +
      chainPath(cx + gw, cy, cx + cl, cy, lg, sh, gp) +
      chainPath(cx, cy - cl, cx, cy - gh, lg, sh, gp) +
      chainPath(cx, cy + gh, cx, cy + cl, lg, sh, gp)
    : chainPath(cx - cl, cy, cx + cl, cy, lg, sh, gp) + chainPath(cx, cy - cl, cx, cy + cl, lg, sh, gp);
  out.push(el('path', { d: cd, fill: 'none', stroke: p.muted, 'stroke-opacity': 0.75, 'stroke-width': t.full ? 0.75 : 0.6 }));

  // Ring: top face in the face colour; the rounded edges show the body colour (a darker shade of
  // it when face and body are the same); hairline outline so that dark cores show on dark pages.
  out.push(el('path', { d: annulus(cx, cy, ro, ri), fill: f.face, 'fill-rule': 'evenodd' }));
  const rim = clamp(0.07 * (ro - ri), 0.8, 0.45 * s);
  const rimColor = f.face !== f.body ? f.body : mix(f.body, '#000000', 0.22);
  out.push(el('path', { d: annulus(cx, cy, ro, ro - rim) + annulus(cx, cy, ri + rim, ri), fill: rimColor, 'fill-rule': 'evenodd' }));
  out.push(el('path', { d: annulus(cx, cy, ro, ri), fill: 'none', stroke: p.fg, 'stroke-opacity': 0.35, 'stroke-width': 1 }));

  // Winding: one copper stroke per pass from its place in the hole to the outer surface, layer
  // by layer so that the upper layers cross over the lower ones. The leads continue the first and
  // the last turn as short tails (same path, so the joints stay clean).
  const wpx = g.o * s;
  const st = cuStyle(wpx);
  const P = (r: number, a: number): [number, number] => [cx + r * s * Math.cos(a), cy + r * s * Math.sin(a)];
  const tails = new Map<number, number[]>();
  const nl = w.list.length;
  if (nl) {
    const k = Math.min(g.strands, nl);
    for (let i = 0; i < k; i++) tails.set(i, [+1]);
    for (let i = nl - k; i < nl; i++) tails.set(i, [...(tails.get(i) ?? []), -1]);
  }
  const splay = 0.14;
  const byLayer = new Map<number, number[]>();
  w.list.forEach((q, i) => {
    const arr = byLayer.get(q.layer);
    if (arr) arr.push(i);
    else byLayer.set(q.layer, [i]);
  });
  const [LX, LY] = [-Math.SQRT1_2, -Math.SQRT1_2];
  for (const k of [...byLayer.keys()].sort((x, y) => x - y)) {
    const idx = byLayer.get(k) ?? [];
    let d = '';
    let hi = '';
    for (const i of idx) {
      const q = w.list[i];
      const [x1, y1] = P(q.r, q.a);
      const [x2, y2] = P(q.R, q.b);
      d += `M${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}`;
      for (const sgn of tails.get(i) ?? []) {
        const a = q.b + sgn * splay;
        d += `M${n(x2)} ${n(y2)}L${n(x2 + t.tail * Math.cos(a))} ${n(y2 + t.tail * Math.sin(a))}`;
      }
      if (st.hi) {
        // Highlight on the side that faces the light (upper left).
        const len = Math.hypot(x2 - x1, y2 - y1) || 1;
        const vx = -(y2 - y1) / len;
        const vy = (x2 - x1) / len;
        const sg = vx * LX + vy * LY >= 0 ? 1 : -1;
        const ox = sg * vx * 0.2 * wpx;
        const oy = sg * vy * 0.2 * wpx;
        hi += `M${n(x1 + (x2 - x1) * 0.16 + ox)} ${n(y1 + (y2 - y1) * 0.16 + oy)}L${n(x1 + (x2 - x1) * 0.84 + ox)} ${n(y1 + (y2 - y1) * 0.84 + oy)}`;
      }
    }
    if (!d) continue;
    // Soft shadow on the layer below (or on the face), offset down-right.
    if (wpx >= 1.2) {
      out.push(
        el('path', {
          d,
          fill: 'none',
          stroke: '#000000',
          'stroke-opacity': k > 0 ? 0.3 : 0.16,
          'stroke-width': wpx + 1,
          'stroke-linecap': 'round',
          transform: `translate(${n(clamp(0.12 * wpx, 0.6, 1.6))} ${n(clamp(0.16 * wpx, 0.8, 2))})`,
        }),
      );
    }
    if (st.edge) out.push(el('path', { d, fill: 'none', stroke: CU_EDGE, 'stroke-width': st.edge, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    out.push(
      el('path', {
        d,
        fill: 'none',
        stroke: st.edge ? CU : mix(CU, CU_EDGE, 0.3),
        'stroke-width': st.core,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }),
    );
    if (hi) out.push(el('path', { d: hi, fill: 'none', stroke: CU_HI, 'stroke-opacity': 0.6, 'stroke-width': st.hi, 'stroke-linecap': 'round' }));
  }

  // Clear hole: dashed circle (only when every pass fits; an overfull hole is closed).
  const rh = (g.hole / 2) * s;
  if (nl && !w.leftover && rh > 1.5) {
    out.push(
      el('path', {
        d: t.full ? dashCircle(cx, cy, rh, 5, 3) : dashCircle(cx, cy, rh, 3, 2.4),
        fill: 'none',
        stroke: p.fg,
        'stroke-opacity': 0.8,
        'stroke-width': t.full ? 1 : 0.8,
      }),
    );
  }
  return out.join('');
}

/** Scale [px per mm] and centre of the top view in a box with margins for the leads (top), the
 *  section mark (right) and the centre lines. */
function topFit(g: Geo, w: Wires, x: number, y: number, bw: number, bh: number, m: Margins): { s: number; cx: number; cy: number } {
  const aw = Math.max(1, bw - m.l - m.r);
  const ah = Math.max(1, bh - m.t - m.b);
  return { s: Math.max(0.01, Math.min(aw, ah) / (2 * windExtent(g, w))), cx: x + m.l + aw / 2, cy: y + m.t + ah / 2 };
}

// ---------------------------------------------------------------------------------------------
// Dimensions

/** Arrowhead length of the dimension lines [px]. */
function arrowLen(c: Ctx): number {
  return clamp(c.fs * 0.58, 6, 9);
}

/** Horizontal dimension between x1 and x2 at height y; text above (up) or below the line. */
function dimH(c: Ctx, x1: number, x2: number, y: number, label: string, up: boolean): string {
  const p = c.p;
  const dfs = c.fs - 1;
  const ah = arrowLen(c);
  const [a, b] = x1 <= x2 ? [x1, x2] : [x2, x1];
  let s: string;
  if (b - a > 2 * ah + 4) {
    s = el('path', { d: `M${n(a)} ${n(y)}H${n(b)}`, fill: 'none', stroke: p.muted, 'stroke-width': 0.8 });
    s += arrowHead(a, y, -1, 0, ah, p.muted) + arrowHead(b, y, 1, 0, ah, p.muted);
  } else {
    // Short dimension: arrows outside, pointing in.
    s = el('path', { d: `M${n(a - ah - 7)} ${n(y)}H${n(b + ah + 7)}`, fill: 'none', stroke: p.muted, 'stroke-width': 0.8 });
    s += arrowHead(a, y, 1, 0, ah, p.muted) + arrowHead(b, y, -1, 0, ah, p.muted);
  }
  s += txt(c, (a + b) / 2, up ? y - 0.42 * dfs : y + 1.12 * dfs, label, { size: dfs, mono: true, anchor: 'middle' });
  return s;
}

/** Vertical dimension between y1 and y2 at x. The text runs along the line (rotated) on the side
 *  `side` (-1 left, +1 right); when it does not fit along the line it stands upright beside it. */
function dimV(c: Ctx, y1: number, y2: number, x: number, label: string, side: -1 | 1, upright: boolean): string {
  const p = c.p;
  const dfs = c.fs - 1;
  const ah = arrowLen(c);
  const [a, b] = y1 <= y2 ? [y1, y2] : [y2, y1];
  let s: string;
  if (b - a > 2 * ah + 4) {
    s = el('path', { d: `M${n(x)} ${n(a)}V${n(b)}`, fill: 'none', stroke: p.muted, 'stroke-width': 0.8 });
    s += arrowHead(x, a, 0, -1, ah, p.muted) + arrowHead(x, b, 0, 1, ah, p.muted);
  } else {
    s = el('path', { d: `M${n(x)} ${n(a - ah - 7)}V${n(b + ah + 7)}`, fill: 'none', stroke: p.muted, 'stroke-width': 0.8 });
    s += arrowHead(x, a, 0, 1, ah, p.muted) + arrowHead(x, b, 0, -1, ah, p.muted);
  }
  const ym = (a + b) / 2;
  if (upright) {
    s += txt(c, x + side * 0.55 * dfs, ym + 0.36 * dfs, label, { size: dfs, mono: true, anchor: side > 0 ? 'start' : 'end' });
  } else {
    const tx = side > 0 ? x + 1.12 * dfs : x - 0.42 * dfs;
    s += txt(c, tx, ym, label, { size: dfs, mono: true, anchor: 'middle', rotate: -90 });
  }
  return s;
}

/** Thin extension line. */
function extLine(c: Ctx, x1: number, y1: number, x2: number, y2: number): string {
  return el('path', { d: `M${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}`, fill: 'none', stroke: c.p.muted, 'stroke-opacity': 0.85, 'stroke-width': 0.6 });
}

// ---------------------------------------------------------------------------------------------
// Side view and section A-A (one scale for both, side by side on one centre line)

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Margins {
  l: number;
  r: number;
  t: number;
  b: number;
}

/** Dimension labels of the side view. */
function sideLabels(g: Geo) {
  return {
    od: `OD ${fx(g.od, 2)}`,
    id: `ID ${fx(g.id, 2)}`,
    ht: `HT ${fx(g.ht, 2)}`,
    stack: `Stack ${fx(g.stack * g.ht, 2)}`,
  };
}

interface Views {
  /** Common scale [px per mm]. */
  s: number;
  side: Box;
  sec: Box;
  /** Content centre line of both views [px]. */
  cy: number;
  /** Horizontal limits of the views area (labels stay inside) [px]. */
  xMin: number;
  xMax: number;
  /** Margins of the side view inside its box. */
  ms: Margins;
  /** Section: px x of the radius `x0` [mm]. */
  secX0: number;
  x0: number;
  htUpright: boolean;
  stackUpright: boolean;
  /** Height used [px]. */
  h: number;
}

/** Content extents in mm: side view half width / half height, section radial range / half height. */
function viewsExtent(g: Geo, w: Wires) {
  const wired = w.list.length > 0;
  const Xs = Math.max(g.od / 2, windExtent(g, w));
  const Ys = (g.stack * g.ht) / 2 + (wired ? g.o : 0);
  const inner = wired ? num(w.layers[w.layers.length - 1].radius_mm) - g.o / 2 : g.idw / 2;
  const x0 = Math.max(0, Math.min(inner, g.idw / 2));
  const x1 = wired ? Math.max(g.odc / 2, windExtent(g, w)) : g.odc / 2;
  const Ya = (g.stack * g.htc) / 2 + (wired ? g.o : 0);
  return { Xs, Ys, x0, x1, Ya };
}

/** Fits the side view and the section into a box of width bw and height bh (Infinity: natural
 *  height for the width) with one scale. */
function fitViews(c: Ctx, g: Geo, w: Wires, bx: number, by: number, bw: number, bh: number, cyWant?: number): Views {
  const fs = c.fs;
  const dfs = fs - 1;
  const e = viewsExtent(g, w);
  const lab = sideLabels(g);
  const gap2 = Math.round(fs * 1.6);
  const off = fs * 1.0;
  const rot = off + 1.4 * dfs;
  const ms: Margins = { l: g.stack > 1 ? rot : Math.round(fs * 0.5), r: rot, t: Math.round(fs * 2.3), b: Math.round(fs * 2.4) };
  const ma: Margins = { l: Math.round(fs * 0.4), r: Math.round(fs * 0.4), t: Math.round(fs * 0.4), b: Math.round(fs * 1.8) };
  // The side view is never narrower than its horizontal dimension texts.
  const minSide = Math.max(textW(lab.od, dfs, true), textW(lab.id, dfs, true)) + 2 * Math.round(fs * 0.5);
  const sw = 2 * e.Xs;
  const sh = 2 * e.Ys;
  const aw = e.x1 - e.x0;
  const ah = 2 * e.Ya;
  const solve = () => {
    const mt = Math.max(ms.t, ma.t);
    const mb = Math.max(ms.b, ma.b);
    const rest = bw - gap2 - ma.l - ma.r;
    let sW = (rest - ms.l - ms.r) / (sw + aw);
    if (sw * sW + ms.l + ms.r < minSide) sW = (rest - minSide) / aw;
    const sH = Number.isFinite(bh) ? (bh - mt - mb) / Math.max(sh, ah) : Infinity;
    return { s: Math.max(0.01, Math.min(sW, sH)), mt, mb };
  };
  let { s, mt, mb } = solve();
  // Vertical dimensions too short for their text along the line: text upright beside the line.
  const need = (label: string) => textW(label, dfs, true) + 2 * arrowLen(c) + 10;
  const htUpright = g.ht * s < need(lab.ht);
  const stackUpright = g.stack > 1 && g.stack * g.ht * s < need(lab.stack);
  if (htUpright || stackUpright) {
    if (htUpright) ms.r = off + 0.6 * dfs + textW(lab.ht, dfs, true) + 4;
    if (stackUpright) ms.l = off + 0.6 * dfs + textW(lab.stack, dfs, true) + 4;
    ({ s, mt, mb } = solve());
  }
  const sideW = Math.max(minSide, sw * s + ms.l + ms.r);
  const secW = aw * s + ma.l + ma.r;
  const h = Math.max(sh, ah) * s + mt + mb;
  const H = Number.isFinite(bh) ? bh : h;
  const extra = Math.max(0, bw - sideW - gap2 - secW);
  // Content centre line: the wanted one (top view axis) when the content fits around it.
  const half = (Math.max(sh, ah) * s) / 2;
  const lo = by + mt + half;
  const hi = by + H - mb - half;
  const cy = cyWant !== undefined && lo <= hi ? clamp(cyWant, lo, hi) : by + mt + (H - mt - mb) / 2;
  const side: Box = { x: bx + extra * 0.2, y: by, w: sideW, h: H };
  const sec: Box = { x: side.x + sideW + gap2 + extra * 0.5, y: by, w: secW, h: H };
  return {
    s,
    side,
    sec,
    cy,
    xMin: bx,
    xMax: bx + bw,
    ms,
    secX0: sec.x + ma.l,
    x0: e.x0,
    htUpright,
    stackUpright,
    h,
  };
}

function sideView(c: Ctx, g: Geo, w: Wires, f: CoreFinish, v: Views): string {
  const p = c.p;
  const out: string[] = [];
  const s = v.s;
  const e = viewsExtent(g, w);
  const cx = v.side.x + v.ms.l + (v.side.w - v.ms.l - v.ms.r) / 2;
  const cy = v.cy;
  const R = (g.od / 2) * s;
  const hc = g.ht * s;
  const H = g.stack * hc;
  const top = cy - H / 2;
  const rc = Math.min(0.06 * g.ht, 0.06 * g.od, 0.6) * s;

  // Light from the front left: brightness of the cylinder at azimuth b (pi / 2 faces the viewer).
  const LIGHT = 0.62 * Math.PI;
  const lit = (b: number) => Math.max(0, Math.cos(b - LIGHT));
  const shade = (color: string, b: number) => {
    const k = lit(b);
    return mix(mix(color, '#000000', 0.46 * (1 - k)), '#ffffff', 0.16 * Math.pow(k, 10));
  };
  const N = 28;
  const strips = (y0: number, h: number, color: string, round: number) => {
    let sOut = '';
    const dx = (2 * R) / N;
    for (let j = 0; j < N; j++) {
      const xa = cx - R + j * dx;
      const xm = (xa + dx / 2 - cx) / R;
      const fill = shade(color, Math.acos(clamp(xm, -1, 1)));
      if (j === 0 || j === N - 1) {
        // End strips carry the rounded corners.
        const wEnd = dx + round + 0.4;
        sOut += el('rect', { x: j === 0 ? xa : xa + dx - wEnd, y: y0, width: wEnd, height: h, rx: round, fill });
      } else sOut += el('rect', { x: xa - 0.3, y: y0, width: dx + 0.6, height: h, fill });
    }
    return sOut;
  };
  for (let i = 0; i < g.stack; i++) {
    const y0 = top + i * hc;
    out.push(strips(y0, hc, f.body, rc));
    // Top face colour: a thin band at the top edge of each core.
    if (f.face !== f.body) {
      const band = clamp(0.1 * hc, 1.4, 4);
      out.push(strips(y0, band, f.face, Math.min(rc, band / 2)));
    }
    out.push(el('rect', { x: cx - R, y: y0, width: 2 * R, height: hc, rx: rc, fill: 'none', stroke: p.fg, 'stroke-opacity': 0.35, 'stroke-width': 1 }));
  }

  // Hidden edges of the hole.
  const rid = (g.id / 2) * s;
  out.push(
    el('path', {
      d: dashPath(cx - rid, top, cx - rid, top + H, [4, 3]) + dashPath(cx + rid, top, cx + rid, top + H, [4, 3]),
      fill: 'none',
      stroke: p.fg,
      'stroke-opacity': 0.5,
      'stroke-width': 0.8,
    }),
  );

  // Front half of the passes: vertical strokes on the outer surface, slightly beyond the faces,
  // the ones near the silhouette first.
  const wpx = g.o * s;
  const st = cuStyle(wpx);
  const yA = top - (g.o / 2) * s;
  const yB = top + H + (g.o / 2) * s;
  const front = w.list.filter((q) => Math.sin(q.b) > 0).sort((a, b) => Math.sin(a.b) - Math.sin(b.b));
  // The engine winds on the coated OD, this view draws the nominal body: the passes are moved in
  // by the coating so that the ones at the silhouette lie on the body instead of beside it.
  const coat = Math.max(0, (g.odc - g.od) / 2);
  for (const q of front) {
    const x = cx + (q.R - coat) * s * Math.cos(q.b);
    const k = 0.35 + 0.65 * lit(q.b);
    const d = `M${n(x)} ${n(yA)}V${n(yB)}`;
    if (st.edge) out.push(el('path', { d, stroke: mix(CU_DARK, CU_EDGE, k), 'stroke-width': st.edge, 'stroke-linecap': 'round' }));
    out.push(el('path', { d, stroke: mix(CU_DARK, st.edge ? CU : mix(CU, CU_EDGE, 0.3), k), 'stroke-width': st.core, 'stroke-linecap': 'round' }));
    if (st.hi && lit(q.b) > 0.55) {
      out.push(
        el('path', {
          d: `M${n(x - 0.2 * wpx)} ${n(yA + 0.35 * wpx)}V${n(yB - 0.35 * wpx)}`,
          stroke: CU_HI,
          'stroke-opacity': n(0.9 * (lit(q.b) - 0.45)),
          'stroke-width': st.hi,
          'stroke-linecap': 'round',
        }),
      );
    }
  }

  // Dimensions (nominal): OD below, ID above, HT right (first core), stack height left.
  const lab = sideLabels(g);
  const X = e.Xs * s;
  const yTop = cy - e.Ys * s;
  const yBot = cy + e.Ys * s;
  const off = c.fs * 1.0;
  const yOD = yBot + off;
  out.push(extLine(c, cx - R, yBot + 2, cx - R, yOD + 4), extLine(c, cx + R, yBot + 2, cx + R, yOD + 4));
  out.push(dimH(c, cx - R, cx + R, yOD, lab.od, false));
  const yID = yTop - off;
  out.push(extLine(c, cx - rid, yTop - 2, cx - rid, yID - 4), extLine(c, cx + rid, yTop - 2, cx + rid, yID - 4));
  out.push(dimH(c, cx - rid, cx + rid, yID, lab.id, true));
  const xHT = cx + X + off;
  out.push(extLine(c, cx + X + 2, top, xHT + 4, top), extLine(c, cx + X + 2, top + hc, xHT + 4, top + hc));
  out.push(dimV(c, top, top + hc, xHT, lab.ht, 1, v.htUpright));
  if (g.stack > 1) {
    const xS = cx - X - off;
    out.push(extLine(c, cx - X - 2, top, xS - 4, top), extLine(c, cx - X - 2, top + H, xS - 4, top + H));
    out.push(dimV(c, top, top + H, xS, lab.stack, -1, v.stackUpright));
  }
  return out.join('');
}

function sectionView(c: Ctx, g: Geo, w: Wires, f: CoreFinish, v: Views): string {
  const p = c.p;
  const fs = c.fs;
  const out: string[] = [];
  const s = v.s;
  const X = (r: number) => v.secX0 + (r - v.x0) * s;
  const Y = (z: number) => v.cy + z * s;
  const hc = g.htc;
  const H = g.stack * hc;

  // Core wall of each core: body colour, 45 degree hatching, face band, outline.
  const hatch = luma(f.body) > 0.45 ? '#000000' : '#ffffff';
  const xa = X(g.idw / 2);
  const xb = X(g.odc / 2);
  for (let i = 0; i < g.stack; i++) {
    const ya = Y(-H / 2 + i * hc);
    const yb = ya + hc * s;
    out.push(el('rect', { x: xa, y: ya, width: xb - xa, height: yb - ya, fill: f.body }));
    const step = clamp(fs * 0.55, 5, 9);
    let d = '';
    for (let k = xa + ya + step; k < xb + yb; k += step) {
      // Line x + y = k clipped to the rectangle.
      const sx = Math.max(xa, k - yb);
      const ex = Math.min(xb, k - ya);
      if (ex - sx > 0.5) d += `M${n(sx)} ${n(k - sx)}L${n(ex)} ${n(k - ex)}`;
    }
    if (d) out.push(el('path', { d, fill: 'none', stroke: hatch, 'stroke-opacity': 0.26, 'stroke-width': 0.7 }));
    if (f.face !== f.body) out.push(el('rect', { x: xa, y: ya, width: xb - xa, height: clamp(0.07 * hc * s, 1.4, 3.5), fill: f.face }));
    out.push(el('rect', { x: xa, y: ya, width: xb - xa, height: yb - ya, fill: 'none', stroke: p.fg, 'stroke-opacity': 0.35, 'stroke-width': 1 }));
  }

  // Winding build: the inner side in its layers, one layer over the faces and on the outer side
  // (more outer layers only when the outer surface is full, as in the top view). A layer that is
  // not full is drawn lighter.
  const layers = w.layers;
  if (!w.list.length || !layers.length || !(g.o > 0)) return out.join('');
  const o = g.o;
  const dpx = o * s;
  const rings = Math.max(1, w.rings);
  const rOut = w.rOut + (rings - 1) * o;
  const yIn = H / 2 - o / 2;
  const yRow = H / 2 + o / 2;
  const partial = (l: WindingLayer) => num(l.used) < num(l.capacity);
  const nCol = Math.max(1, Math.floor(H / o));
  const colY = (j: number) => (nCol > 1 ? -yIn + (j * 2 * yIn) / (nCol - 1) : 0);
  const r1 = num(layers[0].radius_mm);
  const steps = Math.max(1, Math.floor((rOut - r1) / o));
  const rowX: { x: number; part: boolean }[] = [];
  for (let k = layers.length - 1; k >= 0; k--) rowX.push({ x: num(layers[k].radius_mm), part: partial(layers[k]) });
  for (let i = 1; i <= steps; i++) rowX.push({ x: r1 + ((rOut - r1) * i) / steps, part: false });
  const outerX = Array.from({ length: rings }, (_, j) => w.rOut + j * o);
  const total = nCol * (layers.length + rings) + rowX.length * 2;
  if (dpx >= 3 && total <= 4000) {
    const sw = clamp(0.12 * dpx, 0.5, 1.4);
    const circ = (x: number, z: number, part: boolean) => {
      let cOut = el('circle', { cx: X(x), cy: Y(z), r: dpx / 2 - sw / 2, fill: part ? mix(CU, '#ffffff', 0.45) : CU, stroke: part ? mix(CU_EDGE, '#ffffff', 0.25) : CU_EDGE, 'stroke-width': sw });
      if (!part && dpx >= 9) cOut += el('circle', { cx: X(x) - 0.17 * dpx, cy: Y(z) - 0.17 * dpx, r: 0.15 * dpx, fill: CU_HI, 'fill-opacity': 0.6 });
      return cOut;
    };
    for (const l of layers) for (let j = 0; j < nCol; j++) out.push(circ(num(l.radius_mm), colY(j), partial(l)));
    for (const x of outerX) for (let j = 0; j < nCol; j++) out.push(circ(x, colY(j), false));
    for (const q of rowX) out.push(circ(q.x, -yRow, q.part), circ(q.x, yRow, q.part));
  } else {
    // Too small or too many for single conductors: copper bands per layer.
    const band = (x0: number, z0: number, x1: number, z1: number, part: boolean) =>
      el('rect', { x: X(x0), y: Y(z0), width: (x1 - x0) * s, height: (z1 - z0) * s, fill: part ? mix(CU, '#ffffff', 0.45) : CU, stroke: CU_EDGE, 'stroke-width': 0.5 });
    for (const l of layers) out.push(band(num(l.radius_mm) - o / 2, -H / 2, num(l.radius_mm) + o / 2, H / 2, partial(l)));
    out.push(band(g.odc / 2, -H / 2, rOut + o / 2, H / 2, false));
    const xi = num(layers[layers.length - 1].radius_mm) - o / 2;
    out.push(band(xi, -H / 2 - o, rOut + o / 2, -H / 2, false), band(xi, H / 2, rOut + o / 2, H / 2 + o, false));
  }
  // Layer numbers under the inner side (1 = against the core), or the layer count.
  const yl = Y(H / 2 + o) + fs * 1.15;
  const lfs = fs - 2;
  if (dpx >= lfs * 0.62 * String(layers.length).length + 2) {
    layers.forEach((l, k) => out.push(txt(c, X(num(l.radius_mm)), yl, String(k + 1), { size: lfs, mono: true, fill: p.muted, anchor: 'middle' })));
  } else {
    const lab = plural(layers.length, 'layer', 'layers');
    const half = textW(lab, lfs) / 2 + 2;
    const xm = (X(num(layers[layers.length - 1].radius_mm)) + X(r1)) / 2;
    out.push(txt(c, clamp(xm, v.xMin + half, v.xMax - half), yl, lab, { size: lfs, fill: p.muted, anchor: 'middle' }));
  }
  return out.join('');
}

// ---------------------------------------------------------------------------------------------
// Legend

interface LRow {
  k: string;
  v: string;
  /** Shorter forms of the value, used in order when `v` does not fit. */
  alt?: string[];
  mono?: boolean;
  limit?: boolean;
  glyph?: 'paint' | 'wire' | 'hole';
}

interface LegendSpec {
  title: string;
  sub: string;
  rows: LRow[];
  caption: string[];
  foot: string;
  finish: CoreFinish;
}

/** Renders the legend at (x, y) in `cols` columns; returns the markup and its height. */
function legend(c: Ctx, L: LegendSpec, x: number, y: number, width: number, cols: number): { svg: string; h: number } {
  const p = c.p;
  const fs = c.fs;
  const out: string[] = [];
  const rh = Math.round(fs * 1.6);
  const colGap = Math.round(fs * 1.5);
  const colW = (width - (cols - 1) * colGap) / cols;
  const keyW = Math.round(fs * 6.4);
  // Header: part and stack, then the material (same line when it fits).
  const tfs = fs + 3;
  let yy = y + tfs;
  const title = fit(L.title, width, tfs);
  const tw = textW(title, tfs);
  out.push(txt(c, x, yy, title, { size: tfs, weight: 600 }));
  if (L.sub) {
    const room = width - tw - fs;
    if (room >= Math.min(textW(L.sub, fs), fs * 8)) out.push(txt(c, x + tw + fs, yy, fit(L.sub, room, fs), { fill: p.muted }));
    else {
      yy += fs * 1.45;
      out.push(txt(c, x, yy, fit(L.sub, width, fs), { fill: p.muted }));
    }
  }
  yy += fs * 0.75;
  const rule = (yr: number) => el('path', { d: `M${n(x)} ${n(yr)}H${n(x + width)}`, fill: 'none', stroke: p.fg, 'stroke-opacity': 0.16, 'stroke-width': 1 });
  out.push(rule(yy));
  // Rows fill the columns top to bottom; the first columns take the extra row.
  const per = Math.ceil(L.rows.length / cols);
  const base = Math.floor(L.rows.length / cols);
  const extra = L.rows.length - base * cols;
  const slot = (i: number): [number, number] => {
    let col = 0;
    let first = 0;
    while (col < cols - 1 && i >= first + base + (col < extra ? 1 : 0)) {
      first += base + (col < extra ? 1 : 0);
      col++;
    }
    return [col, i - first];
  };
  const y0 = yy;
  L.rows.forEach((r, i) => {
    const [col, line] = slot(i);
    const xr = x + col * (colW + colGap);
    const yb = y0 + line * rh + rh * 0.72;
    out.push(txt(c, xr, yb, fit(r.k, keyW - 6, fs - 1), { size: fs - 1, fill: p.muted }));
    let vx = xr + keyW;
    const gsz = Math.round(fs * 0.95);
    const gy = yb - fs * 0.36;
    if (r.glyph === 'paint') {
      const fin = L.finish;
      const sw = (sx: number, color: string | null) =>
        el('rect', { x: sx, y: gy - gsz / 2, width: gsz, height: gsz, rx: 2, fill: color ?? 'none', stroke: p.fg, 'stroke-opacity': 0.4, 'stroke-width': 0.8 });
      out.push(sw(vx, fin.body));
      vx += gsz + 3;
      const two = !fin.parylene && fin.body !== NEUTRAL && fin.label.includes('/');
      if (two) {
        if (fin.clear) {
          out.push(
            sw(vx, null),
            el('path', { d: `M${n(vx + 1.6)} ${n(gy + gsz / 2 - 1.6)}L${n(vx + gsz - 1.6)} ${n(gy - gsz / 2 + 1.6)}`, fill: 'none', stroke: p.fg, 'stroke-opacity': 0.55, 'stroke-width': 0.8 }),
          );
        } else out.push(sw(vx, fin.face));
        vx += gsz + 3;
      }
      vx += 4;
    } else if (r.glyph === 'wire') {
      const wl = gsz * 1.7;
      out.push(
        el('path', { d: `M${n(vx + 2)} ${n(gy)}H${n(vx + wl)}`, fill: 'none', stroke: CU_EDGE, 'stroke-width': gsz * 0.62, 'stroke-linecap': 'round' }),
        el('path', { d: `M${n(vx + 2)} ${n(gy)}H${n(vx + wl)}`, fill: 'none', stroke: CU, 'stroke-width': gsz * 0.38, 'stroke-linecap': 'round' }),
      );
      vx += wl + gsz * 0.31 + Math.round(fs * 0.5);
    } else if (r.glyph === 'hole') {
      out.push(el('path', { d: dashCircle(vx + gsz / 2, gy, gsz / 2, 2.4, 1.8), fill: 'none', stroke: p.fg, 'stroke-opacity': 0.8, 'stroke-width': 0.9 }));
      vx += gsz + 6;
    }
    const room = xr + colW - vx;
    const forms = [r.v, ...(r.alt ?? [])];
    const v = forms.find((t) => textW(t, fs, !!r.mono) <= room) ?? forms[forms.length - 1];
    out.push(txt(c, vx, yb, fit(v, room, fs, !!r.mono), { mono: !!r.mono, fill: r.limit ? p.limit : p.fg, weight: r.limit ? 600 : undefined }));
  });
  yy = y0 + per * rh + fs * 0.4;
  if (L.caption.length) {
    // Caption lines flow left to right and wrap at the legend width.
    out.push(rule(yy));
    const sep = fs * 1.6;
    let cx = x;
    let row = 0;
    for (const cap of L.caption) {
      const t = fit(cap, width, fs, true);
      const tw2 = textW(t, fs, true);
      if (cx > x && cx + tw2 > x + width) {
        cx = x;
        row++;
      }
      out.push(txt(c, cx, yy + row * rh + rh * 0.72, t, { mono: true }));
      cx += tw2 + sep;
    }
    yy += (row + 1) * rh + fs * 0.4;
  }
  out.push(rule(yy));
  const ffs = fs - 1;
  const lines = wrapText(L.foot, width, ffs);
  lines.forEach((l, i) => out.push(txt(c, x, yy + ffs * 1.4 * (i + 1), l, { size: ffs, fill: p.muted })));
  yy += ffs * 1.4 * lines.length + ffs * 0.5;
  return { svg: out.join(''), h: yy - y };
}

/** Layer use, longest form first ("46 + 6 of 46 / 39"); the legend takes the first that fits. */
function layersText(w: Wires): string[] {
  const ls = w.layers;
  if (!ls.length || !w.list.length) return ['None'];
  const used = ls.map((l) => Math.round(num(l.used)));
  const cap = ls.map((l) => Math.round(num(l.capacity)));
  const total = used.reduce((a, b) => a + b, 0);
  const last = used.length - 1;
  if (ls.length === 1) return [`${used[0]} of ${cap[0]}`];
  const out = [`${used.join(' + ')} of ${cap.join(' / ')}`, `${used.join('+')} of ${cap.join('/')}`];
  if (used[last] >= cap[last]) out.push(`${ls.length} full, ${total} passes`, `${ls.length} full`);
  else out.push(`${ls.length - 1} full + ${used[last]} of ${cap[last]}`, `${ls.length - 1} full + ${used[last]}`);
  return out;
}

function partName(core: CoreShape | undefined, stack: number): string {
  return `${stack > 1 ? `${stack}× ` : ''}${String(core?.id ?? '') || 'Core'}`;
}

function legendSpec(input: CoreDrawInput, g: Geo, w: Wires, f: CoreFinish): LegendSpec {
  const L = input.layout;
  const micrometals = /micrometals/i.test(String(input.material?.vendor ?? ''));
  const coded = !f.parylene && f.body !== NEUTRAL;
  const lt = layersText(w);
  const rows: LRow[] = [
    { k: 'Colour code', v: f.label, glyph: 'paint' },
    {
      k: 'Finish',
      v: f.parylene ? 'Parylene C, ≥ 500 Vrms' : micrometals && coded ? 'UL94V-0, ≥ 500 Vrms' : 'Not specified',
      alt: f.parylene ? ['Parylene C'] : micrometals && coded ? ['UL94V-0'] : undefined,
    },
    { k: 'Turns', v: String(g.turns), mono: true },
    { k: 'Passes', v: `${g.passes} (${g.turns} × ${g.strands})`, alt: [String(g.passes)], mono: true },
    { k: 'Wire', v: `${g.strands} × ${mm(num(L.bare_mm))} mm`, mono: true, glyph: 'wire' },
    { k: 'Wire overall', v: `${mm(g.o)} mm`, mono: true },
    { k: 'Layers', v: lt[0], alt: lt.slice(1), mono: true },
    {
      // With passes left over the hole that remains is too small for the next pass.
      k: 'Clear hole',
      v: w.leftover > 0 ? `${fx(g.hole, 2)} mm, too small` : `${fx(g.hole, 2)} mm`,
      alt: w.leftover > 0 ? [`${fx(g.hole, 2)} mm`] : undefined,
      mono: true,
      limit: w.leftover > 0,
      glyph: 'hole',
    },
  ];
  const full = L.table_full_winding;
  if (typeof full === 'number' && Number.isFinite(full)) {
    const ok = L.within_full_winding !== false;
    const state = ok ? 'within' : 'exceeded';
    rows.push({ k: 'Full winding', v: `${fx(full, 0)} per table, ${state}`, alt: [`${fx(full, 0)}, ${state}`], mono: true, limit: !ok });
  } else rows.push({ k: 'Full winding', v: 'No table data' });
  if (!(g.o > 0) && g.passes > 0) rows.push({ k: 'Fit', v: 'No wire size', limit: true });
  else if (w.leftover > 0) rows.push({ k: 'Fit', v: `${w.leftover} passes do not fit`, alt: [`${w.leftover} do not fit`], limit: true });
  else rows.push({ k: 'Fit', v: g.passes > 0 ? 'All passes fit' : 'No winding' });
  const colours = f.parylene
    ? 'T14, T16 and T20 cores are Parylene C coated, no colour code.'
    : f.body === NEUTRAL
      ? 'Colour code not recognised: drawn in neutral grey.'
      : 'Colours by catalog colour code, face assignment by convention.';
  return {
    title: partName(input.core, g.stack),
    sub: input.material?.name ? String(input.material.name) : '',
    rows,
    caption: (Array.isArray(input.caption) ? input.caption : []).map((s) => String(s ?? '').trim()).filter(Boolean),
    foot: `To scale. Dimensions in mm, nominal; winding drawn on the coated limits. ${colours}`,
    finish: f,
  };
}

// ---------------------------------------------------------------------------------------------
// Drawing

function emptyDrawing(c: Ctx, w: number, h: number, msg: string, label: string): Drawing {
  const body = txt(c, w / 2, h / 2, msg, { fill: c.p.muted, anchor: 'middle' });
  return { svg: svgRoot(w, h, body, c.p, label), w, h };
}

function viewTitle(c: Ctx, x: number, y: number, s: string): string {
  return txt(c, x, y, s, { size: c.fs - 1, fill: c.p.muted, weight: 600 });
}

/** One part of the compact facts line; `bad` parts are warnings (red, never dropped), `alt` is a
 *  shorter form for narrow drawings. */
interface Fact {
  t: string;
  bad?: boolean;
  alt?: string;
}

/** One line of facts under the compact view: one text element per part, placed with monospace
 *  advances (no tspan runs: MuPDF and Word do not advance between tspans reliably). When the line
 *  does not fit at a readable size, the short forms are used, then the parts that are not warnings
 *  are dropped from the end, and the last part is shortened as a last resort. */
function factsLine(c: Ctx, facts: Fact[], W: number, y: number): string {
  const p = c.p;
  const fs = c.fs;
  const avail = W - 8;
  const floor = Math.min(fs, Math.max(9, fs - 3));
  const len = (t: string) => [...t].length;
  const sizeFor = (fl: Fact[]) => Math.min(fs, avail / (0.6 * (fl.reduce((a, f) => a + len(f.t), 0) + 3 * (fl.length - 1))));
  let list = facts.filter((f) => f.t);
  if (!list.length) return '';
  if (sizeFor(list) < floor) list = list.map((f) => (f.alt ? { ...f, t: f.alt } : f));
  while (sizeFor(list) < floor && list.length > 1) {
    let i = list.length - 1;
    while (i >= 0 && list[i].bad) i--;
    if (i < 0) break;
    list = list.filter((_, j) => j !== i);
  }
  const lfs = Math.max(sizeFor(list), Math.min(fs, 8));
  const adv = (t: string) => len(t) * 0.6 * lfs;
  const runs: [string, string, boolean][] = [];
  list.forEach((f, i) => {
    if (i) runs.push([' · ', p.muted, false]);
    runs.push([f.t, f.bad ? p.limit : p.fg, !!f.bad]);
  });
  // Last resort: shorten the last part to the room that is left.
  const used = runs.slice(0, -1).reduce((a, [t]) => a + adv(t), 0);
  const last = runs[runs.length - 1];
  last[0] = fit(last[0], Math.max(0, avail - used) + 0.5, lfs, true);
  let lx = Math.max(4, W / 2 - runs.reduce((a, [t]) => a + adv(t), 0) / 2);
  let out = '';
  for (const [t, color, bad] of runs) {
    const a = adv(t);
    if (t.trim()) out += txt(c, lx + a / 2, y, t.trim(), { size: lfs, mono: true, fill: color, weight: bad ? 600 : undefined, anchor: 'middle' });
    lx += a;
  }
  return out;
}

function drawCompact(c: Ctx, g: Geo, w: Wires, f: CoreFinish, width: unknown, label: string): Drawing {
  const fs = c.fs;
  const W = clamp(Math.round(num(width, 20 * fs)), 120, 1200);
  const lineH = Math.round(fs * 1.9);
  const H = W + lineH;
  const tail = clamp(W * 0.05, 7, 16);
  const t = topFit(g, w, 0, 0, W, W, { l: 7, r: 7, t: tail + 4, b: 7 });
  const body: string[] = [topView(c, g, w, f, t.cx, t.cy, t.s, { full: false, tail })];
  const parts: Fact[] = [{ t: `N ${g.turns}` }];
  if (!(g.o > 0) && g.passes > 0) parts.push({ t: 'no wire size', bad: true, alt: 'no wire' });
  else if (w.leftover > 0) parts.push({ t: `${w.leftover} passes do not fit`, bad: true, alt: `${w.leftover} do not fit` });
  else if (!w.list.length) parts.push({ t: 'no winding' });
  else {
    parts.push({ t: plural(w.layers.length, 'layer', 'layers') });
    parts.push({ t: `hole ${fx(g.hole, 1)} mm`, alt: `Ø ${fx(g.hole, 1)} mm` });
  }
  body.push(factsLine(c, parts, W, W + lineH * 0.6));
  return { svg: svgRoot(W, H, body.join(''), c.p, label), w: W, h: H };
}

function drawFull(c: Ctx, input: CoreDrawInput, g: Geo, w: Wires, f: CoreFinish, width: unknown, label: string): Drawing {
  const p = c.p;
  const fs = c.fs;
  // Layout in multiples of the font size, so that text keeps its size at any width.
  const W = clamp(Math.round(num(width, 75 * fs)), 320, 2400);
  const pad = Math.round(fs * 1.25);
  const gap = Math.round(fs * 2);
  const titleH = Math.round(fs * 1.9);
  const IW = W - 2 * pad;
  const spec = legendSpec(input, g, w, f);
  const legendH = (lw: number, cols: number) => legend(c, spec, 0, 0, lw, cols).h;
  // Passes that do not fit: a two-line note under the top view.
  const noteH = w.leftover > 0 || (!(g.o > 0) && g.passes > 0) ? Math.round(fs * 3) : 0;

  let S: number;
  let tv: Box;
  let vb: Box;
  let leg: { x: number; y: number; w: number; cols: number };
  let H: number;
  if (W / fs >= 70) {
    // Top view and the side view / section in one row on a common centre line, the legend as a
    // title block across the bottom in three columns.
    S = Math.round(Math.min(IW * 0.5, fs * 40));
    const VW = IW - S - gap;
    const nat = fitViews(c, g, w, 0, 0, VW, Infinity).h;
    const row = Math.max(titleH + S + noteH, titleH + Math.min(nat, fs * 40));
    const LH = legendH(IW, 3);
    H = pad + row + gap + LH + pad;
    tv = { x: pad, y: pad, w: S, h: row };
    vb = { x: pad + S + gap, y: pad + titleH, w: VW, h: row - titleH - noteH };
    leg = { x: pad, y: pad + row + gap, w: IW, cols: 3 };
  } else if (W / fs >= 44) {
    // Top view and the legend in the first row, side view and section across the second.
    S = Math.round(Math.min(IW - fs * 17.8 - gap, IW * 0.55));
    const LW = IW - S - gap;
    const LH = legendH(LW, 1);
    const row1 = Math.max(titleH + S + noteH, LH);
    const nat = fitViews(c, g, w, 0, 0, IW, Infinity).h;
    const vh = Math.round(clamp(nat, fs * 13, fs * 20));
    H = pad + row1 + gap + titleH + vh + pad;
    tv = { x: pad, y: pad, w: S, h: row1 };
    leg = { x: pad + S + gap, y: pad, w: LW, cols: 1 };
    vb = { x: pad, y: pad + row1 + gap + titleH, w: IW, h: vh };
  } else {
    // Narrow: everything in one column.
    S = Math.round(Math.min(IW, fs * 30));
    const nat = fitViews(c, g, w, 0, 0, IW, Infinity).h;
    const vh = Math.round(clamp(nat, fs * 12, fs * 24));
    const LH = legendH(IW, 1);
    tv = { x: pad + (IW - S) / 2, y: pad, w: S, h: titleH + S + noteH };
    vb = { x: pad, y: pad + tv.h + gap + titleH, w: IW, h: vh };
    leg = { x: pad, y: vb.y + vh + gap, w: IW, cols: 1 };
    H = leg.y + LH + pad;
  }

  const body: string[] = [];

  // Top view: centred in its column below the title (the column can be taller than the square).
  const tail = clamp(S * 0.055, 10, 24);
  const markLen = Math.round(fs * 2.4);
  const sqTop = tv.y + titleH + Math.max(0, tv.h - titleH - noteH - S) / 2;
  const { s, cx, cy } = topFit(g, w, tv.x, sqTop, S, S, { l: 12, r: Math.round(fs * 2.7) + 6, t: tail + 6, b: 12 });
  const ext = windExtent(g, w) * s;
  // Clear hole label: inside the hole when it fits (centre lines interrupted), else outside.
  const rh = (g.hole / 2) * s;
  const t1 = 'Clear hole';
  const t2 = `Ø ${fx(g.hole, 2)}`;
  const tw = Math.max(textW(t1, fs - 1), textW(t2, fs, true));
  const showHole = w.list.length > 0 && w.leftover === 0 && rh > 1.5;
  const inside = showHole && 2 * rh > tw + fs * 1.4 && 2 * rh > fs * 3.6;
  body.push(viewTitle(c, tv.x, tv.y + fs, 'Top view'));
  body.push(topView(c, g, w, f, cx, cy, s, { full: true, tail, gap: inside ? { w: tw + fs * 0.9, h: fs * 3 } : undefined }));

  // Section plane A-A through the wall at 3 o'clock, viewed from the front (arrow).
  {
    const x0 = cx + Math.max(ext, (g.odc / 2) * s) + 5;
    const x1 = x0 + markLen * 0.6;
    const ah = arrowLen(c) + 1;
    const ya = cy - markLen * 0.62;
    body.push(
      el('path', { d: `M${n(x0)} ${n(cy)}H${n(x1)}`, fill: 'none', stroke: p.fg, 'stroke-width': 2.4 }),
      el('path', { d: `M${n(x1)} ${n(cy + 1.2)}V${n(ya + ah * 0.6)}`, fill: 'none', stroke: p.fg, 'stroke-width': 1 }),
      arrowHead(x1, ya, 0, -1, ah, p.fg),
      txt(c, x1 + fs * 0.45, cy - markLen * 0.22, 'A', { weight: 600 }),
    );
  }

  // Clear hole label: inside, or outside with a leader to the lower right.
  if (showHole) {
    if (inside) {
      body.push(
        txt(c, cx, cy - fs * 0.32, t1, { size: fs - 1, fill: p.muted, anchor: 'middle' }),
        txt(c, cx, cy + fs * 0.98, t2, { mono: true, anchor: 'middle' }),
      );
    } else {
      const a = Math.PI / 4;
      const px = cx + rh * Math.cos(a);
      const py = cy + rh * Math.sin(a);
      const r2 = ext + fs * 0.9;
      const qx = cx + r2 * Math.cos(a);
      const qy = cy + r2 * Math.sin(a);
      const lab = `${t1} ${t2}`;
      const lw = textW(lab, fs - 1);
      const tx = Math.min(tv.x + S, qx + fs * 0.7 + lw);
      body.push(
        el('circle', { cx: px, cy: py, r: 1.7, fill: p.fg }),
        el('path', { d: `M${n(px)} ${n(py)}L${n(qx)} ${n(qy)}H${n(tx - lw - 4)}`, fill: 'none', stroke: p.fg, 'stroke-opacity': 0.85, 'stroke-width': 0.8 }),
        txt(c, tx, qy + fs * 0.33, lab, { size: fs - 1, anchor: 'end' }),
      );
    }
  }

  // Passes that do not fit: red note under the top view.
  if (noteH) {
    const yb = sqTop + S + fs * 1.05;
    const total = g.passes;
    const msg = !(g.o > 0) ? 'No wire size: winding not drawn' : `${w.leftover} passes do not fit`;
    body.push(txt(c, tv.x, yb, fit(msg, S, fs), { weight: 600, fill: p.limit }));
    if (g.o > 0) body.push(txt(c, tv.x, yb + fs * 1.35, fit(`${w.list.length} of ${total} placed inside the core`, S, fs - 1), { size: fs - 1, fill: p.muted }));
  }

  // Side view and section A-A: one scale, one centre line.
  const v = fitViews(c, g, w, vb.x, vb.y, vb.w, vb.h, W / fs >= 70 ? cy : undefined);
  const secTitle = 'Section A-A';
  body.push(viewTitle(c, v.side.x, vb.y - titleH + fs, 'Side view'));
  body.push(sideView(c, g, w, f, v));
  body.push(viewTitle(c, Math.min(v.sec.x, vb.x + vb.w - textW(secTitle, fs - 1)), vb.y - titleH + fs, secTitle));
  body.push(sectionView(c, g, w, f, v));

  body.push(legend(c, spec, leg.x, leg.y, leg.w, leg.cols).svg);
  const Hi = Math.ceil(H);
  return { svg: svgRoot(W, Hi, body.join(''), p, label), w: W, h: Hi };
}

/** Core preview drawing (to scale): the full engineering view (top view, side view, section A-A,
 *  dimensions, legend) or the compact top view with one line of winding facts. */
export function drawCore(input: CoreDrawInput, p: Palette, o: CoreDrawOptions = {}): Drawing {
  const c: Ctx = { p, fs: num(p?.fs, 12) > 0 ? num(p?.fs, 12) : 12 };
  const compact = o?.variant === 'compact';
  const stack = Math.max(1, Math.round(num(input?.stack, num(input?.layout?.stack, 1))));
  const g = input?.layout ? geoOf(input.layout, stack) : null;
  const label = `Core preview: ${partName(input?.core, stack)}${g ? `, N ${g.turns}` : ''}`;
  if (!g || !input?.core || !input?.material) {
    const w0 = clamp(Math.round(num(o?.width, compact ? 20 * c.fs : 75 * c.fs)), 120, 2400);
    return emptyDrawing(c, w0, compact ? Math.round(w0 * 0.6) : Math.round(clamp(w0 * 0.3, 120, 360)), 'No geometry for this core', label);
  }
  const f = coreFinish(input.core, input.material);
  const w = placeWires(input.layout, g);
  return compact ? drawCompact(c, g, w, f, o?.width, label) : drawFull(c, input, g, w, f, o?.width, label);
}
