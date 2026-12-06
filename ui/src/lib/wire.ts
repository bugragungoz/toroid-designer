// Wire size presets for the sidebar: AWG 10 to 40 and common metric diameters.
// Presentation data only. The engine takes the bare copper diameter in mm (Wire.diameter_mm);
// the AWG diameters follow the gauge definition d = 0.127 mm · 92^((36 − n) / 39), the same
// formula the engine uses for the AWG columns of the catalog winding tables.

import { fx } from './format';

export interface WirePreset {
  /** Stable select value: 'awg-20', 'mm-0.8'. */
  id: string;
  kind: 'awg' | 'metric';
  /** Gauge number (AWG presets), null for metric sizes. */
  awg: number | null;
  /** Bare copper diameter [mm]; AWG sizes rounded to 4 decimals like the catalog tables. */
  d: number;
  /** Option text: 'AWG 20 · 0.812 mm', '0.80 mm'. */
  label: string;
}

export interface WirePresetGroup {
  label: string;
  items: WirePreset[];
}

/** Gauge range offered as presets. */
export const AWG_MIN = 10;
export const AWG_MAX = 40;

/** Common metric bare diameters 0.2 to 2.0 mm (the R20 preferred sizes plus 0.30, 0.60,
 *  0.75 and 1.50 mm, which are widely stocked). */
const METRIC_MM = [
  0.2, 0.224, 0.25, 0.28, 0.3, 0.315, 0.355, 0.4, 0.45, 0.5, 0.56, 0.6, 0.63, 0.71, 0.75, 0.8, 0.9, 1.0, 1.12,
  1.25, 1.4, 1.5, 1.6, 1.8, 2.0,
];

/** A diameter matches a preset within this distance [mm] (AWG sizes printed with 3 decimals,
 *  e.g. 0.812 for AWG 20, still match). */
export const MATCH_TOL_MM = 0.0005;

/** Bare diameter of gauge n [mm]: 0.127 · 92^((36 − n) / 39). */
export function awgDiameter(n: number): number {
  return 0.127 * Math.pow(92, (36 - n) / 39);
}

/** Gauge of a bare diameter as a real number (inverse of awgDiameter); null for d <= 0. */
export function awgOf(d: number): number | null {
  if (!(typeof d === 'number' && Number.isFinite(d) && d > 0)) return null;
  return 36 - (39 * Math.log(d / 0.127)) / Math.log(92);
}

/** Diameter text: 3 decimals for AWG sizes (4 below 0.1 mm), metric sizes with 2 decimals unless
 *  the third carries information (0.80 mm, 0.224 mm). */
export function wireMm(d: number, kind: 'awg' | 'metric' = 'metric'): string {
  if (kind === 'awg') return fx(d, d < 0.1 ? 4 : 3);
  const s = fx(d, 3);
  return /\.\d\d0$/.test(s) ? s.slice(0, -1) : s;
}

function round4(v: number): number {
  return Math.round(v * 1e4) / 1e4;
}

/** AWG 10 (thickest) to AWG 40 (thinnest). */
export const AWG_PRESETS: WirePreset[] = Array.from({ length: AWG_MAX - AWG_MIN + 1 }, (_, i) => {
  const n = AWG_MIN + i;
  const d = round4(awgDiameter(n));
  return { id: `awg-${n}`, kind: 'awg' as const, awg: n, d, label: `AWG ${n} · ${wireMm(d, 'awg')} mm` };
});

/** Metric sizes, thinnest first. */
export const METRIC_PRESETS: WirePreset[] = METRIC_MM.map((d) => ({
  id: `mm-${d}`,
  kind: 'metric' as const,
  awg: null,
  d,
  label: `${wireMm(d)} mm`,
}));

export const WIRE_PRESETS: WirePreset[] = [...AWG_PRESETS, ...METRIC_PRESETS];

/** Option groups for a select: AWG first, then metric. */
export const PRESET_GROUPS: WirePresetGroup[] = [
  { label: 'AWG', items: AWG_PRESETS },
  { label: 'Metric', items: METRIC_PRESETS },
];

/** The preset a diameter matches (closest within MATCH_TOL_MM), or null for a custom size. */
export function matchPreset(d: number): WirePreset | null {
  if (!(typeof d === 'number' && Number.isFinite(d) && d > 0)) return null;
  let best: WirePreset | null = null;
  let dist = Infinity;
  for (const p of WIRE_PRESETS) {
    const e = Math.abs(p.d - d);
    if (e <= MATCH_TOL_MM + 1e-12 && e < dist) {
      best = p;
      dist = e;
    }
  }
  return best;
}

export function presetById(id: string): WirePreset | null {
  return WIRE_PRESETS.find((p) => p.id === id) ?? null;
}

/** Nearest whole gauge within the preset range ('AWG 20'), null outside AWG 10 to 40 by more than
 *  half a gauge or for d <= 0. */
export function nearestAwg(d: number): WirePreset | null {
  const g = awgOf(d);
  if (g === null || g < AWG_MIN - 0.5 || g > AWG_MAX + 0.5) return null;
  const n = Math.min(AWG_MAX, Math.max(AWG_MIN, Math.round(g)));
  return AWG_PRESETS[n - AWG_MIN] ?? null;
}
