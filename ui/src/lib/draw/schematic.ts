// Power-stage schematic of the converter topology with the ideal switch states of one mode.
//
// A pure SVG string builder in the style of a datasheet application diagram: orthogonal wires on a
// grid, junction dots only at T-junctions, one ground symbol on the PGND rail, N-channel MOSFETs
// with body diodes, the inductor highlighted in the accent colour. Presentation attributes only
// (no <style>, classes, filters, foreignObject, rgba() or 'transparent'), dashes drawn as explicit
// segments (MuPDF ignores stroke-dasharray), font attributes on every text element (MuPDF does not
// inherit them), so the same markup works on screen, in exported SVG / PNG files, in Word and in
// MuPDF. Every text that can come from data files or user input goes through esc().
//
// Switch states (TPS55289 datasheet 7.3.11): "When the TPS55289 operates exclusively in the buck
// or boost regions, one of the high-side MOSFETs is constantly on." Buck mode: S1 switches with
// D = Vout / Vin, S2 with 1 - D, S4 stays on, S3 stays off. Boost mode: S3 switches with
// D = 1 - Vin / Vout, S4 with 1 - D, S1 stays on, S2 stays off. The datasheet does not name the
// power MOSFETs, so they are S1..S4 with their roles. Every number shown comes from the caller
// (operating point, engine solution); the code here only formats and lays out.

import type { Palette } from '../chart';
import type { Mode, OperatingPoint, Solution, Topology } from '../types';
import { fx, sig } from '../format';
import { esc, n, MONO, type Drawing } from './svg';

export type SwitchState = 'pwm' | 'on' | 'off';
export interface SwitchInfo {
  id: 'S1' | 'S2' | 'S3' | 'S4';
  /** Position in the power stage, e.g. 'buck high side'. */
  role: string;
  /** null: no state (topology only, or the mode is not possible in this topology). */
  state: SwitchState | null;
  /** Fraction of the period the switch conducts (D, 1 - D, 1 when on, 0 when off); null if unknown. */
  duty: number | null;
}

const ROLES: Record<Topology, [SwitchInfo['id'], string][]> = {
  fsbb: [
    ['S1', 'buck high side'],
    ['S2', 'buck low side'],
    ['S3', 'boost low side'],
    ['S4', 'boost high side'],
  ],
  buck: [
    ['S1', 'high side'],
    ['S2', 'low side'],
  ],
  boost: [
    ['S3', 'low side'],
    ['S4', 'high side'],
  ],
};

/** The switch of a leg that conducts for D (S1 in buck mode, S3 in boost mode); its partner gets 1 - D. */
function isDutySwitch(id: SwitchInfo['id']): boolean {
  return id === 'S1' || id === 'S3';
}

/**
 * Ideal switch states of a topology in a mode (switches in the order S1..S4 of the topology).
 * The switching leg runs with D (S1 in buck mode, S3 in boost mode) and its partner with 1 - D;
 * in the four-switch buck-boost the idle leg keeps its high side on and its low side off.
 * `mode` null, or a mode the topology cannot run in (boost in a buck converter and vice versa),
 * gives switches without states. `duty` is clamped to 0..1; null or not finite gives duty null
 * for the switching leg.
 */
export function switchStates(topology: Topology, mode: Mode | null, duty: number | null): SwitchInfo[] {
  const roles = ROLES[topology] ?? ROLES.fsbb;
  const ok = mode !== null && (topology === 'fsbb' || topology === mode);
  const d = ok && duty !== null && Number.isFinite(duty) ? Math.min(1, Math.max(0, duty)) : null;
  return roles.map(([id, role]): SwitchInfo => {
    if (!ok) return { id, role, state: null, duty: null };
    const buckLeg = id === 'S1' || id === 'S2';
    if ((mode === 'buck') === buckLeg) {
      return { id, role, state: 'pwm', duty: d === null ? null : isDutySwitch(id) ? d : 1 - d };
    }
    const highSide = id === 'S1' || id === 'S4';
    return { id, role, state: highSide ? 'on' : 'off', duty: highSide ? 1 : 0 };
  });
}

/** Short state text of a switch: "PWM, D 0.60", "PWM, 1-D", "on", "off", or "" without a state. */
export function switchStateText(s: SwitchInfo): string {
  if (s.state === 'on') return 'on';
  if (s.state === 'off') return 'off';
  if (s.state === 'pwm') {
    if (!isDutySwitch(s.id)) return 'PWM, 1-D';
    return s.duty === null ? 'PWM, D' : `PWM, D ${fx(s.duty, 2)}`;
  }
  return '';
}

export interface SchematicInput {
  topology: Topology;
  /** null: topology only, no switch states. With a solution the states follow the solution's mode. */
  mode: Mode | null;
  /** Operating point for the VIN / VOUT / IOUT values (defaults to solution.op). */
  op?: OperatingPoint | null;
  /** Engine solution of the point: duty cycle, IL, ΔI, output current after the power limit. */
  solution?: Solution | null;
  /** Inductor caption under the inductor, e.g. '2x T90-26 · N 26 · 33.4 µH'. Escaped. */
  inductor: string;
  /** Heading, e.g. 'Boost, highest current'. Escaped. */
  title?: string;
  /** Switching frequency for the header (the solution does not carry it). */
  fsw_hz?: number | null;
}

// ---------------------------------------------------------------------------------------------
// Text metrics (layout only; the real font may differ by a few per cent, the layout keeps margins)

/** Advance widths of Helvetica / Arial in 1/1000 em for ASCII 32..126. */
const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, // space .. /
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, // 0-9
  278, 278, 584, 584, 584, 556, 1015, // : ; < = > ? @
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, // A-Z
  278, 278, 278, 469, 556, 333, // [ \ ] ^ _ `
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, // a-z
  334, 260, 334, 584, // { | } ~
];
const WIDE: Record<string, number> = { 'Δ': 612, 'µ': 556, '·': 278, '°': 400, '−': 584, '…': 1000, '≥': 584, '≤': 584 };

/** Estimated width of a text run in px (Geist and Arial run up to ~6 % wider than Helvetica). */
function textW(s: string, size: number, o: { mono?: boolean; bold?: boolean } = {}): number {
  if (o.mono) return [...s].length * 0.6 * size;
  let em = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    em += c >= 32 && c <= 126 ? HELV[c - 32] : (WIDE[ch] ?? 600);
  }
  return (em / 1000) * size * 1.06 * (o.bold ? 1.07 : 1);
}

/** Text cut to a width with an ellipsis (no separator left dangling before it). */
function fitText(s: string, size: number, maxW: number, bold = false): string {
  let t = s.replace(/\s+/g, ' ').trim();
  if (textW(t, size, { bold }) <= maxW) return t;
  while (t.length > 1 && textW(t + '…', size, { bold }) > maxW) t = t.slice(0, -1);
  return t.replace(/[\s·,;:]+$/, '') + '…';
}

/**
 * Splits a caption into at most two lines of at most `maxW`, at the ' · ' separators (else at
 * spaces): the most balanced split where both lines fit, otherwise as much as fits on the first
 * line and the rest cut on the second.
 */
function wrap2(s: string, size: number, maxW: number): string[] {
  const t = s.replace(/\s+/g, ' ').trim();
  if (!t) return [];
  if (textW(t, size) <= maxW) return [t];
  const sep = t.includes(' · ') ? ' · ' : ' ';
  const parts = t.split(sep);
  let best: [string, string] | null = null;
  let bestW = Infinity;
  let greedy = 0;
  for (let k = 1; k < parts.length; k++) {
    const a = parts.slice(0, k).join(sep);
    const b = parts.slice(k).join(sep);
    const wa = textW(a, size);
    if (wa <= maxW) greedy = k;
    const w = Math.max(wa, textW(b, size));
    if (w <= maxW && w < bestW) {
      bestW = w;
      best = [a, b];
    }
  }
  if (best) return best;
  if (greedy === 0) return [fitText(t, size, maxW)];
  return [parts.slice(0, greedy).join(sep), fitText(parts.slice(greedy).join(sep), size, maxW)];
}

/** Compact input value: up to 4 significant digits without trailing zeros (12, 16.8, 0.25). */
function val(v: number): string {
  const s = sig(v, 4);
  const x = Number(s);
  return Number.isFinite(x) ? String(x) : s;
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ---------------------------------------------------------------------------------------------
// SVG primitives

type Attrs = Record<string, string | number | null | undefined>;

function el(tag: string, a: Attrs, body?: string): string {
  let s = '';
  for (const [k, v] of Object.entries(a)) {
    if (v === null || v === undefined || v === '') continue;
    s += ` ${k}="${typeof v === 'number' ? n(v) : esc(v)}"`;
  }
  return body === undefined ? `<${tag}${s}/>` : `<${tag}${s}>${body}</${tag}>`;
}

/** Stroke of a part of the drawing; `dash` [on, off] draws explicit dash segments. */
interface Ink {
  color: string;
  width: number;
  dash?: [number, number];
}

type P = [number, number];

/** Polyline; with a dash pattern every segment is cut into explicit dashes. */
function wire(pts: P[], k: Ink): string {
  if (pts.length < 2) return '';
  if (k.dash) {
    const [on, off] = k.dash;
    let d = '';
    for (let i = 1; i < pts.length; i++) {
      const [x1, y1] = pts[i - 1];
      const [x2, y2] = pts[i];
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (len <= 0) continue;
      const ux = (x2 - x1) / len;
      const uy = (y2 - y1) / len;
      // centre the pattern so both ends carry a dash of the same length
      const count = Math.max(1, Math.round((len + off) / (on + off)));
      const step = (len + off) / count;
      const dash = Math.max(step - off, step * 0.5);
      for (let j = 0; j < count; j++) {
        const s = j * step;
        const e = Math.min(s + dash, len);
        d += `M${n(x1 + ux * s)} ${n(y1 + uy * s)}L${n(x1 + ux * e)} ${n(y1 + uy * e)}`;
      }
    }
    return el('path', { d, fill: 'none', stroke: k.color, 'stroke-width': k.width, 'stroke-linecap': 'butt' });
  }
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${n(x)} ${n(y)}`).join('');
  return el('path', { d, fill: 'none', stroke: k.color, 'stroke-width': k.width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
}

function seg(x1: number, y1: number, x2: number, y2: number, k: Ink): string {
  return wire([[x1, y1], [x2, y2]], k);
}

function poly(pts: P[], color: string): string {
  return el('polygon', { points: pts.map(([x, y]) => `${n(x)},${n(y)}`).join(' '), fill: color, stroke: color, 'stroke-width': 0.8, 'stroke-linejoin': 'round' });
}

function dot(x: number, y: number, color: string, r = 3.2): string {
  return el('circle', { cx: x, cy: y, r, fill: color });
}

interface TextStyle {
  size: number;
  fill: string;
  /** Text font (the palette font); numbers use MONO with `mono`. */
  font: string;
  anchor?: 'start' | 'middle' | 'end';
  weight?: number;
  mono?: boolean;
}

/** A text run; later runs follow the previous one (gap in px), `dy` shifts the baseline. */
interface Run {
  text: string;
  style?: Partial<Omit<TextStyle, 'font' | 'anchor'>>;
  gap?: number;
  dy?: number;
}

/**
 * Text at (x, y). Font family, size, weight and fill are set on every text and tspan element:
 * MuPDF (PNG checks, PDF) does not inherit them from the <svg> or <g> parents. Several runs
 * (tspans with their own font, weight or colour) are only allowed with the start anchor: MuPDF
 * anchors every tspan on its own, so a centred or right-aligned line with tspans falls apart
 * there. Runs with another anchor are joined into one.
 */
function text(x: number, y: number, parts: string | Run[], st: TextStyle): string {
  let runs: Run[] = typeof parts === 'string' ? [{ text: parts }] : parts;
  if (runs.length > 1 && st.anchor && st.anchor !== 'start') runs = [{ text: runs.map((r) => r.text).join(' ') }];
  const family = (mono: boolean | undefined) => (mono ? MONO : st.font);
  const body = runs
    .filter((r) => r.text !== '')
    .map((r, i) => {
      const s = r.style ?? {};
      return el(
        'tspan',
        {
          dx: i > 0 ? (r.gap ?? 5) : undefined,
          dy: r.dy,
          'font-family': family(s.mono ?? st.mono),
          'font-size': s.size ?? st.size,
          'font-weight': s.weight ?? st.weight,
          fill: s.fill ?? st.fill,
        },
        esc(r.text),
      );
    })
    .join('');
  return el(
    'text',
    {
      x,
      y,
      'font-family': family(st.mono),
      'font-size': st.size,
      'font-weight': st.weight,
      fill: st.fill,
      'text-anchor': st.anchor && st.anchor !== 'start' ? st.anchor : undefined,
    },
    body,
  );
}

// ---------------------------------------------------------------------------------------------
// Symbols

/** MOSFET geometry relative to the drain-source line x0 and the centre cy (px). */
const FET = {
  /** channel and gate plate offset towards the gate side */
  chan: 12,
  gate: 19,
  /** gate lead length beyond the plate */
  lead: 15,
  /** half height of the channel and the gate plate */
  half: 15,
  plate: 13,
  /** drain and source stubs above / below the centre */
  stub: 11.5,
  /** body diode: offset to the other side and half height of its loop */
  diode: 14,
  loop: 20,
} as const;
/** Gate lead end, measured from x0 towards the gate side. */
const GATE_END = FET.gate + FET.lead;

/**
 * N-channel enhancement MOSFET with body diode. Drain up, source down, the drain-source lead at
 * x0, gate on side g (+1 right, -1 left), body diode on the other side (anode at the source).
 * The leads above cy - stub and below cy + stub are wires, drawn by the caller. `on` draws a
 * closed (continuous) channel for a switch that is held on.
 */
function mosfet(x0: number, cy: number, g: 1 | -1, color: string, width: number, on: boolean): string {
  const xc = x0 + g * FET.chan;
  const xg = x0 + g * FET.gate;
  const body: Ink = { color, width };
  const chan: Ink = { color, width: width + (on ? 1.6 : 1.1) };
  const out: string[] = [];
  // gate plate and gate lead
  out.push(seg(xg, cy - FET.plate, xg, cy + FET.plate, body));
  out.push(seg(xg, cy, x0 + g * GATE_END, cy, body));
  // channel: three segments (enhancement mode), one bar when the switch is held on
  if (on) out.push(seg(xc, cy - FET.half, xc, cy + FET.half, chan));
  else {
    out.push(seg(xc, cy - FET.half, xc, cy - 7.5, chan));
    out.push(seg(xc, cy - 3.5, xc, cy + 3.5, chan));
    out.push(seg(xc, cy + 7.5, xc, cy + FET.half, chan));
  }
  // drain stub; source stub with the body tied to the source; arrow into the channel (N-channel)
  out.push(wire([[x0, cy - FET.stub], [xc, cy - FET.stub]], body));
  out.push(wire([[xc, cy + FET.stub], [x0, cy + FET.stub], [x0, cy], [x0 + g * 4, cy]], body));
  out.push(poly([[xc - g * 1.6, cy], [x0 + g * 4, cy - 3.6], [x0 + g * 4, cy + 3.6]], color));
  // body diode: anode at the source, cathode (bar) at the drain
  const xd = x0 - g * FET.diode;
  const thin: Ink = { color, width: Math.max(1, width - 0.4) };
  out.push(wire([[x0, cy - FET.loop], [xd, cy - FET.loop], [xd, cy - 5]], thin));
  out.push(wire([[xd, cy + 5], [xd, cy + FET.loop], [x0, cy + FET.loop]], thin));
  out.push(poly([[xd - 5.2, cy + 5], [xd + 5.2, cy + 5], [xd, cy - 4.4]], color));
  out.push(seg(xd - 6, cy - 5, xd + 6, cy - 5, { color, width }));
  out.push(dot(x0, cy - FET.loop, color, 2.2), dot(x0, cy + FET.loop, color, 2.2));
  return out.join('');
}

/** Inductor with four turns from xa to xb at height y and the powder-core mark (two dashed lines). */
function inductorSymbol(xa: number, xb: number, y: number, color: string): string {
  const r = (xb - xa) / 8;
  let d = `M${n(xa)} ${n(y)}`;
  for (let i = 0; i < 4; i++) d += `a${n(r)} ${n(r)} 0 0 1 ${n(2 * r)} 0`;
  const core: Ink = { color, width: 1.4, dash: [6, 3.5] };
  return (
    el('path', { d, fill: 'none', stroke: color, 'stroke-width': 2.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }) +
    seg(xa + 2, y - r - 5, xb - 2, y - r - 5, core) +
    seg(xa + 2, y - r - 9.5, xb - 2, y - r - 9.5, core)
  );
}

/** Capacitor between y1 and y2 at x (plates at the middle). */
function capacitor(x: number, y1: number, y2: number, k: Ink): string {
  const cy = (y1 + y2) / 2;
  const plate: Ink = { color: k.color, width: 2.4 };
  return seg(x, y1, x, cy - 4.5, k) + seg(x, cy + 4.5, x, y2, k) + seg(x - 13, cy - 4.5, x + 13, cy - 4.5, plate) + seg(x - 13, cy + 4.5, x + 13, cy + 4.5, plate);
}

/** DC voltage source between y1 (+) and y2 (-). */
function source(x: number, y1: number, y2: number, k: Ink): string {
  const cy = (y1 + y2) / 2;
  const r = 17;
  const s: Ink = { color: k.color, width: 1.5 };
  return (
    seg(x, y1, x, cy - r, k) +
    seg(x, cy + r, x, y2, k) +
    el('circle', { cx: x, cy, r, fill: 'none', stroke: k.color, 'stroke-width': k.width }) +
    seg(x - 4, cy - 7.5, x + 4, cy - 7.5, s) +
    seg(x, cy - 11.5, x, cy - 3.5, s) +
    seg(x - 4, cy + 8, x + 4, cy + 8, s)
  );
}

/** Resistor (zigzag) between y1 and y2, body 40 px tall at the middle. */
function resistor(x: number, y1: number, y2: number, k: Ink): string {
  const cy = (y1 + y2) / 2;
  const h = 20;
  const z: P[] = [[x, y1], [x, cy - h]];
  for (let i = 1; i <= 6; i++) z.push([x + (i % 2 ? 7 : -7), cy - h + ((2 * i - 1) * h) / 6]);
  z.push([x, cy + h], [x, y2]);
  return wire(z, k);
}

function ground(x: number, y: number, k: Ink): string {
  return seg(x, y, x, y + 10, k) + seg(x - 10, y + 10, x + 10, y + 10, k) + seg(x - 6.5, y + 14.5, x + 6.5, y + 14.5, k) + seg(x - 3, y + 19, x + 3, y + 19, k);
}

// ---------------------------------------------------------------------------------------------
// Drawing

/** Text sizes in px at the natural size; laid out to stay readable when shown 600 px wide. */
const FS = { title: 17, node: 15, label: 14, note: 13.5, sub: 10.5 } as const;
/** Line pitch of the switch label blocks. */
const PITCH = 17;
/** Outer margin, distance rail to switching node, horizontal room of the inductor. */
const PAD = 16;
const LEG = 104;
const SPAN = 232;
/** Gap between the gate lead end and the switch label block. */
const LABEL_GAP = 7;

const TOPO_NAME: Record<Topology, string> = { fsbb: 'four-switch buck-boost', buck: 'buck', boost: 'boost' };

function outsideNote(topo: Topology): string {
  if (topo === 'buck') return 'Operating point outside the buck range (Vin must be above Vout): no switch states.';
  if (topo === 'boost') return 'Operating point outside the boost range (Vin must be below Vout): no switch states.';
  return 'Operating point outside the converter range: no switch states.';
}

function modeNote(topo: Topology, mode: Mode): string {
  if (topo === 'fsbb') {
    return mode === 'buck'
      ? 'Buck mode: S1 and S2 switch (D = Vout / Vin), S4 stays on, S3 stays off (TPS55289 datasheet 7.3.11).'
      : 'Boost mode: S3 and S4 switch (D = 1 - Vin / Vout), S1 stays on, S2 stays off (TPS55289 datasheet 7.3.11).';
  }
  return topo === 'buck'
    ? 'Synchronous buck: S1 conducts for D = Vout / Vin, S2 for the rest of the period.'
    : 'Synchronous boost: S3 conducts for D = 1 - Vin / Vout, S4 for the rest of the period.';
}

/**
 * Power-stage schematic: input source with Cin, the switch legs of the topology (S1..S4 as
 * N-channel MOSFETs with body diodes, gates and labels on the outside), the inductor between the
 * switching nodes (highlighted, caption under it, current arrow with IL and ΔI over it), Cout and
 * the load. With a mode the switches show their ideal states: the switching leg in the accent
 * colour ("PWM, D 0.60" / "PWM, 1-D"), a constantly-on switch with a closed channel ("on"), an off
 * switch muted with dashed leads ("off"). A solution decides the mode (its duty cycle and mode
 * always match); a point outside the topology (solution.valid false) shows no states and a muted
 * note. Natural size about 870 x 330 for the four-switch buck-boost, about 720 x 330 for buck and
 * boost; the size depends only on the topology and on whether there is a header and a note, so
 * it does not jump between operating points. `o.width` scales the whole drawing to that width.
 */
export function drawSchematic(input: SchematicInput, p: Palette, o: { width?: number } = {}): Drawing {
  const topo: Topology = input.topology in ROLES ? input.topology : 'fsbb';
  const sol = input.solution ?? null;
  const op = input.op ?? sol?.op ?? null;
  const pointOk = sol === null || sol.valid;
  // With a solution the states follow its mode, so they always match its duty cycle.
  const want: Mode | null = input.mode === null ? null : sol ? sol.mode : input.mode;
  const modeOk = want !== null && (topo === 'fsbb' || topo === want);
  const mode: Mode | null = modeOk && pointOk ? want : null;
  const sw = switchStates(topo, mode, mode !== null && sol ? sol.duty : null);
  const byId = new Map(sw.map((s) => [s.id, s]));

  let note = '';
  if (want !== null && mode === null) {
    note = !pointOk ? outsideNote(topo) : `${capital(want)} mode is not possible in a ${TOPO_NAME[topo]} converter: no switch states.`;
  } else if (mode !== null) note = modeNote(topo, mode);
  else if (topo === 'fsbb') note = 'Buck mode when Vin ≥ Vout, boost mode when Vin < Vout (TPS55289).';

  const fg = p.fg;
  const dim = p.muted;
  const acc = p.accent;
  const k: Ink = { color: fg, width: 1.7 };
  const dead: Ink = { color: dim, width: 1.5, dash: [4.5, 3.5] };

  const fsw = input.fsw_hz;
  const info = [mode ? `${capital(mode)} mode` : '', fsw && Number.isFinite(fsw) && fsw > 0 ? `fsw ${val(fsw / 1000)} kHz` : '']
    .filter(Boolean)
    .join(' · ');
  const rawTitle = (input.title ?? '').replace(/\s+/g, ' ').trim();
  const header = rawTitle !== '' || info !== '';

  // ---- Layout (fixed per topology: the width does not depend on the values shown) ----------
  const yT = header ? 60 : 34; // VIN / VOUT rail
  const yM = yT + LEG; // switching nodes, inductor
  const yG = yM + LEG; // PGND rail
  const cyHi = (yT + yM) / 2;
  const cyLo = (yM + yG) / 2;

  const roles = (ROLES[topo] ?? ROLES.fsbb).map(([, r]) => r);
  const blockW = Math.max(textW('S4', FS.node, { bold: true }), textW('PWM, D 0.00', FS.label, { bold: true }), ...roles.map((r) => textW(r, FS.label)));
  const outW = Math.max(textW('Load', FS.label), textW('IOUT', FS.node, { bold: true }) + 5 + textW('00.00 A', FS.node, { mono: true }));
  const voutW = textW('VOUT', FS.node, { bold: true }) + 5 + textW('00.00 V', FS.node, { mono: true });
  const legRoom = GATE_END + LABEL_GAP + blockW + 14; // leg to the next part on the gate side

  const xS = PAD + 36; // source
  const xCi = xS + 68; // Cin
  let xA = 0; // buck leg (S1 / S2), gates and labels on the left
  let xB = 0; // boost leg (S3 / S4), gates and labels on the right
  let xL1: number; // inductor terminals
  let xL2: number;
  let xCo: number;
  if (topo === 'fsbb') {
    xA = Math.round(xCi + legRoom);
    xB = xA + SPAN;
    xL1 = xA;
    xL2 = xB;
    xCo = Math.round(xB + legRoom);
  } else if (topo === 'buck') {
    xA = Math.round(xCi + legRoom);
    xL1 = xA;
    xL2 = xA + SPAN;
    xCo = xL2;
  } else {
    xL1 = xCi;
    xB = xCi + SPAN;
    xL2 = xB;
    xCo = Math.round(xB + legRoom);
  }
  const xR = xCo + 66; // load
  const W = Math.ceil(Math.max(xR + 16 + outW, xCo - 6 + voutW) + PAD);
  const H = yG + (note ? 62 : 34);
  const xLc = (xL1 + xL2) / 2; // inductor centre
  const yIn = topo === 'boost' ? yM : yT; // input rail
  const yOut = topo === 'buck' ? yM : yT; // output rail

  const wires: string[] = [];
  const parts: string[] = [];
  const dots: string[] = [];
  const labels: string[] = [];
  const J = (x: number, y: number) => dots.push(dot(x, y, fg));
  const lbl = (x: number, y: number, s: string | Run[], st: Partial<Omit<TextStyle, 'font'>> = {}) =>
    labels.push(text(x, y, s, { size: st.size ?? FS.label, fill: st.fill ?? fg, font: p.font, anchor: st.anchor, weight: st.weight, mono: st.mono }));
  const sub = (main: string, low: string): Run[] => [{ text: main }, { text: low, style: { size: FS.sub }, gap: 0.5, dy: 3.5 }];

  // ---- Header: title left, mode and fsw right -------------------------------------------------
  const infoW = info ? textW(info, FS.label) : 0;
  if (rawTitle) lbl(PAD, 25, fitText(rawTitle, FS.title, W - 2 * PAD - infoW - 24, true), { size: FS.title, weight: 600 });
  if (info) lbl(W - PAD, 25, info, { fill: dim, anchor: 'end' });

  // ---- Input: source and Cin between the input rail and PGND ----------------------------------
  parts.push(source(xS, yIn, yG, k));
  parts.push(capacitor(xCi, yIn, yG, k));
  lbl(xCi + 18, (yIn + yG) / 2 + 5, sub('C', 'in'));
  J(xCi, yIn);
  J(xCi, yG);
  lbl(xS - 15, yIn - 11, [{ text: 'VIN', style: { weight: 600 } }, ...(op ? [{ text: `${val(op.vin)} V`, style: { mono: true } }] : [])], { size: FS.node });

  // ---- Output: Cout and the load between the output rail and PGND -----------------------------
  parts.push(capacitor(xCo, yOut, yG, k));
  lbl(xCo + 18, (yOut + yG) / 2 + 5, sub('C', 'out'));
  J(xCo, yOut);
  J(xCo, yG);
  parts.push(resistor(xR, yOut, yG, k));
  const yLoad = (yOut + yG) / 2;
  const yArr = (yOut + yLoad - 20) / 2 + 4; // current arrow on the upper lead of the load
  parts.push(poly([[xR, yArr + 5], [xR - 4.5, yArr - 4], [xR + 4.5, yArr - 4]], fg));
  lbl(xR + 16, yLoad - 4, 'Load', { fill: dim });
  if (op) {
    const iout = sol ? sol.iout : op.iout;
    lbl(xR + 16, yLoad + 14, [
      { text: 'IOUT', style: { weight: 600 } },
      { text: `${val(iout)} A`, style: { mono: true } },
    ], { size: FS.node });
    // the engine limits the output current to Pmax / Vout
    if (sol && sol.iout < op.iout * (1 - 1e-6)) lbl(xR + 16, yLoad + 31, 'power limit', { fill: dim, size: FS.note });
  }
  lbl(xCo - 6, yOut - 11, [{ text: 'VOUT', style: { weight: 600 } }, ...(op ? [{ text: `${val(op.vout)} V`, style: { mono: true } }] : [])], { size: FS.node });

  // ---- Rails ----------------------------------------------------------------------------------
  wires.push(wire([[xS, yIn], [topo === 'boost' ? xCi : xA, yIn]], k));
  wires.push(wire([[xS, yG], [xR, yG]], k));
  wires.push(wire([[topo === 'buck' ? xCo : xB, yOut], [xR, yOut]], k));

  // ---- Switch legs ----------------------------------------------------------------------------
  /** One switch between y1 (drain node) and y2 (source node); gate and labels on side g. */
  const drawSwitch = (id: SwitchInfo['id'], x0: number, y1: number, y2: number, g: 1 | -1) => {
    const s = byId.get(id);
    const st = s?.state ?? null;
    const cy = (y1 + y2) / 2;
    const color = st === 'pwm' ? acc : st === 'off' ? dim : fg;
    const width = st === 'off' ? 1.5 : 1.7;
    const leads = wire([[x0, y1], [x0, cy - FET.stub]], st === 'off' ? dead : k) + wire([[x0, cy + FET.stub], [x0, y2]], st === 'off' ? dead : k);
    const glyph = mosfet(x0, cy, g, color, width, st === 'on');
    // an idle switch and its branch fade back (group opacity reads as idle in every theme)
    if (st === 'off') parts.push(`<g opacity="0.6">${leads}${glyph}</g>`);
    else {
      wires.push(leads);
      parts.push(glyph);
    }
    // label block beyond the gate lead: id, role, state
    const anchor = g > 0 ? 'start' : 'end';
    const lx = x0 + g * (GATE_END + LABEL_GAP);
    const stTxt = s ? switchStateText(s) : '';
    const y0 = stTxt ? cy - PITCH + 5 : cy - PITCH / 2 + 5;
    lbl(lx, y0, id, { size: FS.node, weight: 700, fill: st === 'pwm' ? acc : st === 'off' ? dim : fg, anchor });
    lbl(lx, y0 + PITCH, s?.role ?? '', { fill: dim, anchor });
    if (stTxt) lbl(lx, y0 + 2 * PITCH, stTxt, { fill: color, anchor, weight: st === 'off' ? 400 : 600 });
  };

  if (xA) {
    drawSwitch('S1', xA, yT, yM, -1);
    drawSwitch('S2', xA, yM, yG, -1);
    J(xA, yM);
    J(xA, yG);
    lbl(xA + 9, yM - 9, topo === 'fsbb' ? 'SW1' : 'SW', { size: FS.node, weight: 600 });
  }
  if (xB) {
    drawSwitch('S4', xB, yT, yM, 1);
    drawSwitch('S3', xB, yM, yG, 1);
    J(xB, yM);
    J(xB, yG);
    lbl(xB - 9, yM - 9, topo === 'fsbb' ? 'SW2' : 'SW', { size: FS.node, weight: 600, anchor: 'end' });
  }
  if (topo === 'boost') J(xCi, yM);

  // ---- Inductor (highlighted), current over it, caption under it -----------------------------
  const lw = 104;
  const xa = xLc - lw / 2;
  const xb = xLc + lw / 2;
  const r = lw / 8;
  parts.push(el('rect', { x: xa - 14, y: yM - r - 17, width: lw + 28, height: r + 29, rx: 9, fill: acc, 'fill-opacity': 0.11, stroke: acc, 'stroke-opacity': 0.35, 'stroke-width': 1 }));
  wires.push(seg(xL1, yM, xa, yM, k), seg(xb, yM, xL2, yM, k));
  parts.push(inductorSymbol(xa, xb, yM, acc));
  // caption: up to two lines between the body diodes of the switch legs
  const capW = SPAN - 2 * (FET.diode + 14);
  wrap2(input.inductor ?? '', FS.label, capW).forEach((line, i) => lbl(xLc, yM + 33 + i * PITCH, line, { anchor: 'middle' }));
  if (sol && sol.valid && Number.isFinite(sol.il) && Number.isFinite(sol.di)) {
    const ya = yM - r - 26;
    parts.push(seg(xLc - 46, ya, xLc + 38, ya, { color: acc, width: 1.6 }));
    parts.push(poly([[xLc + 48, ya], [xLc + 37, ya - 4.6], [xLc + 37, ya + 4.6]], acc));
    lbl(xLc, ya - 10, fitText(`IL ${sig(sol.il, 3)} A, ΔI ${sig(sol.di, 3)} A p-p`, FS.label, capW + 20), { anchor: 'middle', weight: 600 });
  }

  // ---- Ground symbol under the PGND rail -------------------------------------------------------
  parts.push(ground(xLc, yG, k));
  J(xLc, yG);
  lbl(xLc + 15, yG + 20, 'PGND', { size: FS.label, weight: 600, fill: dim });

  if (note) lbl(PAD, H - 15, fitText(note, FS.note, W - 2 * PAD), { fill: dim, size: FS.note });

  // ---- Root -----------------------------------------------------------------------------------
  const stateText = sw
    .filter((s) => s.state !== null)
    .map((s) => `${s.id} ${switchStateText(s)}`)
    .join('; ');
  const label =
    `${rawTitle ? rawTitle + ': ' : ''}${capital(TOPO_NAME[topo])} power stage` +
    (mode ? `, ${mode} mode` : '') +
    (stateText ? ` (${stateText})` : '');
  const body = wires.join('') + parts.join('') + dots.join('') + labels.join('');
  const scale = o.width && o.width > 0 ? o.width / W : 1;
  const w = W * scale;
  const h = H * scale;
  const bg = p.bg && p.bg !== 'transparent' ? el('rect', { width: W, height: H, fill: p.bg }) : '';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(W)} ${n(H)}" width="${n(w)}" height="${n(h)}" ` +
    `font-family="${esc(p.font)}" font-size="${FS.label}" fill="${esc(fg)}" role="img" aria-label="${esc(label)}">` +
    `<title>${esc(label)}</title>${bg}${body}</svg>`;
  return { svg, w, h };
}
