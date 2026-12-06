// Chart options for one operating point: the ideal inductor current and voltage over the periods
// of a `waveform` result, and the DC-bias excursion (%µ against H with the valley, average and
// peak points of the ripple). Both are built with lineOption so they look like the other charts of
// the app; the returned option is post-processed only for what LineSpec cannot express (tick
// interval, reference-label placement, the shaded excursion band, the point-label column).
// Every number comes from the engine; the code here only selects, formats and lays out.

import { MarkAreaComponent } from 'echarts/components';
import { echarts, lineOption, type Ln, type Option, type Palette, type Pt, type Ref } from '../chart';
import { fx, sig } from '../format';
import type { BiasPoint, MuCurve, Waveform } from '../types';

// chart.ts registers mark lines and points; the excursion band needs mark areas as well.
echarts.use([MarkAreaComponent]);

/** The parts of a lineOption result that are adjusted here. */
interface MarkLineItem {
  label?: Record<string, unknown>;
}
interface SeriesOpt {
  type?: string;
  data?: unknown[];
  markLine?: { data?: MarkLineItem[] };
  markArea?: unknown;
  z?: number;
}
interface AxisOpt {
  interval?: number;
  axisLabel?: Record<string, unknown>;
}

/** Compact operating-point value: up to 4 significant digits without trailing zeros. */
function val(v: number): string {
  const s = sig(v, 4);
  const x = Number(s);
  return Number.isFinite(x) ? String(x) : s;
}

function pointTitle(w: Waveform, what: string): string {
  const op = w.solution.op;
  return `${w.mode === 'buck' ? 'Buck' : 'Boost'} at Vin ${val(op.vin)} V, Vout ${val(op.vout)} V: ${what}`;
}

/** 1, 2, 2.5 or 5 x 10^k, the smallest one not below x. */
function niceStep(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(x)));
  const f = x / e;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * e;
}

/** Axis range on whole multiples of a nice step (ECharts counts the ticks from the minimum). */
interface AxisFit {
  min: number;
  max: number;
  step: number;
}

/**
 * The axis with 3 to 8 nice intervals that puts `lo` closest to the fraction `fLo` and `hi`
 * closest to `fHi` of the height (both strictly inside). With `zero` the axis starts at 0 and
 * only `hi` is placed.
 */
function fitAxis(lo: number, hi: number, fLo: number, fHi: number, zero: boolean): AxisFit {
  const ideal = Math.max(hi - (zero ? 0 : lo), 1e-9) / Math.max(fHi - (zero ? 0 : fLo), 0.05);
  const clean = (v: number) => +v.toPrecision(12);
  let best: AxisFit = { min: zero ? 0 : lo, max: zero ? hi / fHi : lo + ideal, step: niceStep(ideal / 5) };
  let bestCost = Infinity;
  for (const div of [10, 8, 6, 5, 4, 3]) {
    const step = niceStep(ideal / div);
    const a0 = zero ? 0 : Math.floor(lo / step - 1e-9);
    const b0 = Math.ceil(hi / step + 1e-9);
    for (let a = a0; a >= a0 - (zero ? 0 : 3); a--) {
      for (let b = b0; b <= b0 + 4; b++) {
        const count = b - a;
        if (count < 3 || count > 8) continue;
        const f1 = (lo - a * step) / (count * step);
        const f2 = (hi - a * step) / (count * step);
        const cost = (zero ? 0 : Math.abs(f1 - fLo)) + Math.abs(f2 - fHi) + 0.01 * count;
        if (cost < bestCost) {
          bestCost = cost;
          best = { min: clean(a * step), max: clean(b * step), step };
        }
      }
    }
  }
  return best;
}

/** Sets the tick interval of a lineOption axis; an end label off the ticks is hidden. */
function applyAxis(ax: AxisOpt, f: AxisFit): void {
  const onTick = (v: number) => Math.abs(v / f.step - Math.round(v / f.step)) < 1e-6;
  ax.interval = f.step;
  ax.axisLabel = { ...(ax.axisLabel ?? {}), showMinLabel: onTick(f.min), showMaxLabel: onTick(f.max) };
}

/**
 * Removes the quotes from every fontFamily of an option. ECharts 5.6 server-side rendering
 * (renderSvg) writes the family into a double-quoted style attribute without escaping, so a family
 * list with double quotes ('"Geist Sans", ...' of the screen palettes) makes the exported SVG
 * malformed. Unquoted names made of words ("Geist Sans, Geist, system-ui, sans-serif") are valid
 * CSS, and MuPDF reads them too (it falls back to a serif font for single-quoted ones).
 */
function plainFontFamilies(o: Option): Option {
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v !== null && typeof v === 'object') {
      const rec = v as Record<string, unknown>;
      for (const [k, x] of Object.entries(rec)) {
        if (k === 'fontFamily' && typeof x === 'string') rec[k] = x.replace(/["']/g, '');
        else walk(x);
      }
    }
  };
  walk(o);
  return o;
}

/** Index of the first long-dash style of the palette, for the voltage trace and the other fits. */
function dashedStyle(p: Palette): number {
  const i = p.dash.findIndex((d, k) => k > 0 && Array.isArray(d) && d[0] >= 5);
  return i > 0 ? i : 1;
}

/**
 * Inductor current iL (left axis, solid, series 0) and voltage vL (right axis, dashed step line,
 * series 1) over the periods of the waveform, with Ipk / IL / Ivalley lines and the end of the
 * first on-time. The current axis starts at zero so the DC level and the ripple ratio read
 * directly, with the peak at about two thirds of the height; the voltage axis puts the on level
 * near the top and the off level near the bottom, so the levels frame the current instead of
 * crossing it. Returns null for an invalid operating point and for one without a finite ripple
 * (zero inductance or switching frequency: the engine sends the infinite currents as null).
 */
export function waveformOption(p: Palette, w: Waveform, withTitle: boolean): Option | null {
  if (!w || !w.valid || w.t_us.length < 2 || w.tv_us.length < 2 || !(w.period_us > 0)) return null;
  if (!Number.isFinite(w.ipk) || !Number.isFinite(w.ivalley)) return null;
  const tEnd = w.t_us[w.t_us.length - 1] > 0 ? w.t_us[w.t_us.length - 1] : w.periods * w.period_us;

  // Current axis: from zero with the peak near 68 % of the height (room for the Ipk label, clear
  // of the on level). A negative valley (forced CCM at light load) goes near 25 %.
  const iAx = w.ivalley >= 0 ? fitAxis(0, Math.max(w.ipk, 1e-9), 0, 0.68, true) : fitAxis(w.ivalley, w.ipk, 0.25, 0.68, false);
  // Voltage axis: on level near 85 %, off level near 15 % of the height.
  const vAx = fitAxis(Math.min(w.v_off, w.v_on), Math.max(w.v_off, w.v_on), 0.15, 0.85, false);
  // Time axis: 0 to the end of the last period; ticks on a nice step.
  const tAx: AxisFit = { min: 0, max: tEnd, step: niceStep(tEnd / 5) };

  const iData = w.t_us.map((t, k): [number, number] => [t, w.i_a[k]]);
  // The voltage vertices are already a step function (two vertices per edge): no `step` here.
  const vData = w.tv_us.map((t, k): [number, number] => [t, w.v_v[k]]);
  const series: Ln[] = [
    { name: 'iL', data: iData, style: 0 },
    { name: 'vL', data: vData, style: dashedStyle(p), yAxis: 1, width: p.report ? 1.8 : 1.5 },
  ];
  const ipkText = `Ipk ${sig(w.ipk, 3)} A`;
  const ilText = `IL ${sig(w.il, 3)} A`;
  const ivText = `Ivalley ${sig(w.ivalley, 3)} A`;
  // A ripple of less than about a label height cannot carry three labels: one line says it all.
  const tiny = (w.ipk - w.ivalley) / (iAx.max - iAx.min) < 0.12;
  const hlines: Ref[] = [
    { value: w.ipk, label: tiny ? `${ipkText}, ${ilText}, ${ivText}` : ipkText, kind: 'mark' },
    { value: w.ivalley, label: ivText, kind: 'mark' },
    { value: w.il, label: ilText, kind: 'mark' },
  ];
  const vlines: Ref[] = [{ value: w.ton_us, label: `ton ${sig(w.ton_us, 3)} µs`, kind: 'mark' }];

  const opt = lineOption(
    p,
    {
      title: pointTitle(w, 'iL and vL'),
      xName: 't [µs]',
      yName: 'iL [A]',
      y2Name: 'vL [V]',
      xMin: 0,
      xMax: tEnd,
      yMin: iAx.min,
      yMax: iAx.max,
      y2Min: vAx.min,
      y2Max: vAx.max,
      series,
      hlines,
      vlines,
      legend: 'top',
    },
    withTitle,
  );

  const axes = opt.yAxis as AxisOpt[];
  applyAxis(axes[0], iAx);
  applyAxis(axes[1], vAx);
  applyAxis(opt.xAxis as AxisOpt, tAx);

  // Reference-line labels where nothing else is drawn. Above Ipk and below Ivalley the current
  // never goes; IL is labelled above its line at the end where the current is below it: the
  // left end while it rises from the valley (first D / 4 of the plot), the right end while it
  // falls to the valley (last (1 - D) / 4). Ipk takes the other end, so the two never meet when
  // the ripple is small. Ivalley goes to the left end, where vL is at its on level near the top,
  // unless the on-time is short and its edge would run through the label. A tiny ripple gets the
  // one combined label above Ipk at the end with the longer flat stretch of vL. The ton label
  // sits at the foot of its line: left of it vL is at the on level.
  const ml = (opt.series as SeriesOpt[])[0].markLine?.data ?? [];
  const place = (k: number, position: string | null) => {
    const item = ml[k];
    if (!item?.label) return;
    if (position === null) item.label.show = false;
    else item.label.position = position;
  };
  const ilLeft = w.duty > 0.5;
  const nv = vlines.length;
  if (tiny) {
    place(nv + 0, ilLeft ? 'insideStartTop' : 'insideEndTop');
    place(nv + 1, null);
    place(nv + 2, null);
  } else {
    place(nv + 0, ilLeft ? 'insideEndTop' : 'insideStartTop');
    place(nv + 1, w.duty >= 0.3 ? 'insideStartBottom' : 'insideEndBottom');
    place(nv + 2, ilLeft ? 'insideStartTop' : 'insideEndTop');
  }
  place(0, 'insideStartTop');
  return plainFontFamilies(opt);
}

/**
 * The DC-bias curves with the fit in use first (the design's `bias_fit` id), as biasOption
 * expects; the order of the others is kept. An unknown id keeps the order (the engine then uses
 * the material's first fit).
 */
export function curvesInUseFirst(curves: MuCurve[], fitId: string | null | undefined): MuCurve[] {
  const k = curves.findIndex((c) => c.id === fitId);
  return k > 0 ? [curves[k], ...curves.slice(0, k), ...curves.slice(k + 1)] : curves.slice();
}

/** End of the catalog DC-bias graphs [Oe] (Micrometals T-series catalog, printed p.26). The catalog
 *  fit holds only on the range of its graph (printed p.28): curves are drawn up to here, further
 *  only when an excursion goes beyond it. */
export const FIT_H_MAX_OE = 350;

/** Legend name of a DC-bias fit: its label up to the formula ("Catalog fit"), else its id. */
function fitName(c: MuCurve): string {
  const head = String(c.label ?? '').split(':')[0].trim();
  return head || `${c.id} fit`;
}

/** %µ of a curve at H, linear in log H between its samples (ascending H); null outside it. */
function muAt(c: MuCurve, h: number): number | null {
  const hs = c.h_oe;
  if (!(h > 0)) return null;
  for (let k = 1; k < hs.length; k++) {
    if (h >= hs[k - 1] && h <= hs[k]) {
      const a = Math.log(hs[k - 1]);
      const b = Math.log(hs[k]);
      const f = b > a ? (Math.log(h) - a) / (b - a) : 0;
      return c.mu_pct[k - 1] + f * (c.mu_pct[k] - c.mu_pct[k - 1]);
    }
  }
  return null;
}

/** Ratio of the bias points' %µ to a curve: one value when it is the same at every point inside
 *  the curve's H range (within 0.2 %), else null. */
function ratioOn(c: MuCurve, pts: BiasPoint[]): number | null {
  const rs: number[] = [];
  for (const b of pts) {
    const m = muAt(c, b.h_oe);
    if (m !== null && m > 0 && b.mu_pct > 0) rs.push(b.mu_pct / m);
  }
  if (!rs.length) return null;
  const mean = rs.reduce((s, r) => s + r, 0) / rs.length;
  return rs.every((r) => Math.abs(r / mean - 1) < 2e-3) ? mean : null;
}

/**
 * The curve the engine used for the bias points and the %µ multiplier it applied. The engine's
 * `mu_curves` returns the plain fits while the bias points carry the design's %µ multiplier, so
 * the fit in use is the one the points lie on, scaled by one common ratio: first a curve with
 * ratio 1, else one with a common ratio (the multiplier), else the first curve as it is.
 * Among equal candidates the earlier curve wins (see curvesInUseFirst).
 */
function fitInUse(cs: MuCurve[], pts: BiasPoint[]): { index: number; factor: number } {
  const ratios = cs.map((c) => ratioOn(c, pts));
  const exact = ratios.findIndex((r) => r !== null && Math.abs(r - 1) < 2e-3);
  if (exact >= 0) return { index: exact, factor: 1 };
  const scaled = ratios.findIndex((r) => r !== null);
  if (scaled >= 0) return { index: scaled, factor: ratios[scaled] as number };
  return { index: 0, factor: 1 };
}

/**
 * %µ against H (log x like the catalog) for the DC-bias fits: the fit in use solid (the first
 * curve, or the one the bias points lie on; with the design's %µ multiplier when the points show
 * one), the others thinner and dashed. The ripple excursion between the valley and the peak H is
 * shaded, the valley, average and peak points are marked and labelled with their %µ, and
 * `muMinPct` adds the limit line. Pass the curves of `mu_curves` for the same design, ideally
 * through curvesInUseFirst. Returns null for an invalid operating point or without curves.
 */
export function biasOption(p: Palette, curves: MuCurve[], w: Waveform, muMinPct: number | null, withTitle: boolean): Option | null {
  const valid = (curves ?? []).filter((c) => c && c.h_oe.length > 1 && c.h_oe.length === c.mu_pct.length);
  if (!w || !w.valid || !valid.length) return null;

  const bias = [w.valley, w.avg, w.peak];
  const use = fitInUse(valid, bias);
  const cs = [valid[use.index], ...valid.filter((_, i) => i !== use.index)];
  const factor = use.factor;
  const scaled = Math.abs(factor - 1) >= 2e-3;
  const many = cs.length > 1;

  const series: Ln[] = cs.map((c, i) => {
    const name = i === 0 && scaled ? `${fitName(c)} × ${val(factor)}` : fitName(c);
    return {
      name: i === 0 && many ? `${name} (in use)` : name,
      data: c.h_oe.map((h, k): [number, number] => [h, i === 0 ? c.mu_pct[k] * factor : c.mu_pct[k]]),
      // the fit in use solid in the first series colour, the others thin and dashed
      style: i === 0 ? 0 : dashedStyle(p) + i - 1,
      width: i === 0 ? undefined : p.report ? 1.4 : 1.2,
    };
  });

  // Whole decades that hold the curves and the excursion.
  const hs = cs.flatMap((c) => c.h_oe).filter((h) => h > 0);
  const hMin = Math.min(...hs, w.valley.h_oe > 0 ? w.valley.h_oe : Infinity);
  const hMax = Math.max(...hs, w.peak.h_oe);
  const xMin = Math.pow(10, Math.floor(Math.log10(hMin) + 1e-9));
  const xMax = Math.pow(10, Math.ceil(Math.log10(hMax) - 1e-9));
  // %µ from 0 to 100 like the catalog (the fits start a little above 100 % at 1 Oe), higher in
  // steps of 20 when a curve or a point is well above, e.g. with a %µ multiplier above 1.
  const muTop = Math.max(...series.flatMap((s) => s.data.map((d) => d[1])), w.valley.mu_pct, w.peak.mu_pct, muMinPct ?? 0);
  const yMax = muTop <= 103 ? 100 : Math.ceil(muTop / 20) * 20;

  // Valley, average and peak current on the curve of the fit in use (those inside the H range;
  // the average of a negative-valley ripple can lie below it).
  const marks = [
    { name: 'valley', b: w.valley },
    { name: 'avg', b: w.avg },
    { name: 'peak', b: w.peak },
  ].filter((m) => m.b.h_oe >= xMin && m.b.h_oe <= xMax && Number.isFinite(m.b.mu_pct));
  const markText = (m: (typeof marks)[number]) => `${m.name} ${fx(m.b.mu_pct, 1)} %`;
  const points: Pt[] = marks.map((m) => ({ x: m.b.h_oe, y: m.b.mu_pct, label: markText(m) }));
  const hlines: Ref[] = muMinPct !== null && Number.isFinite(muMinPct) ? [{ value: muMinPct, label: `µ min ${val(muMinPct)} %`, kind: 'limit' }] : [];

  const opt = lineOption(
    p,
    {
      title: pointTitle(w, 'DC-bias excursion'),
      xName: 'H [Oe]',
      yName: 'Permeability [% of µi]',
      xLog: true,
      xMin,
      xMax,
      yMin: 0,
      yMax,
      series,
      points,
      hlines,
      legend: 'top',
    },
    withTitle,
  );
  (opt.yAxis as AxisOpt[])[0].interval = 20;

  const ser = opt.series as SeriesOpt[];
  // Shaded excursion between the valley and the peak H (a negative valley current crosses
  // H = 0, so the band then starts at the left edge).
  const hLo = w.valley.i_a > 0 && w.valley.h_oe > xMin ? w.valley.h_oe : xMin;
  const hHi = Math.min(Math.max(w.peak.h_oe, hLo), xMax);
  ser[0].markArea = {
    silent: true,
    animation: false,
    label: { show: false },
    itemStyle: { color: p.accent, opacity: p.report ? 0.13 : 0.16 },
    data: [[{ xAxis: hLo }, { xAxis: hHi }]],
  };

  // The point labels form one column (valley, avg, peak from the top, the order of the points on
  // the falling curve) anchored at a single point, so close points never overlap: upper right of
  // the peak, or lower left of the valley. Both sides are clear of the fit in use (it falls) and of
  // the band. The side is the one with fewer conflicts: the column leaving the plot, another fit,
  // the µ min line or its label inside the column; the upper right wins a tie. The column size in
  // axis units depends on the chart size, so the conflicts are counted for a small and a large plot.
  const pts = ser.find((s) => s.type === 'scatter');
  if (pts && marks.length) {
    const count = marks.length;
    const lh = p.fs + 3; // label pitch [px]
    const fsl = p.fs - 1; // point label size (lineOption)
    const lgSpan = Math.log(xMax / xMin) || 1;
    const textW = 9 + fsl * 0.56 * Math.max(...marks.map((m) => markText(m).length)); // far edge from the anchor [px]
    const textH = 10 + (count - 1) * lh + fsl / 2 + 1; // far edge from the anchor [px]
    const limit = hlines[0];
    const limitW = limit ? 8 + fsl * 0.56 * limit.label.length : 0;
    const plots = [
      [380, 220],
      [900, 470],
    ]; // plot width and height [px]
    const cost = (ur: boolean): number => {
      const a = (ur ? marks[count - 1] : marks[0]).b;
      const s = ur ? 1 : -1;
      let c = 0;
      for (const [pw, ph] of plots) {
        const dh = (px: number) => (px / pw) * lgSpan; // px across to ln H
        const dmu = (px: number) => (px / ph) * yMax; // px up to %µ
        // column box: H from hA to hB, %µ from lo to hi
        const h0 = a.h_oe * Math.exp(s * dh(9));
        const h1 = a.h_oe * Math.exp(s * dh(textW));
        const hA = Math.min(h0, h1);
        const hB = Math.max(h0, h1);
        const lo = ur ? a.mu_pct + dmu(3) : a.mu_pct - dmu(textH);
        const hi = ur ? a.mu_pct + dmu(textH) : a.mu_pct - dmu(3);
        // inside the plot (the right margin takes a little of the column)
        if (hB > xMax * Math.exp(dh(16)) || hA < xMin / 1.001 || hi > yMax || lo < 0) c += 4;
        for (const other of cs.slice(1)) {
          for (let j = 0; j <= 12; j++) {
            const m = muAt(other, hA * Math.pow(hB / hA, j / 12));
            if (m !== null && m >= lo - dmu(2) && m <= hi + dmu(2)) {
              c += 2;
              break;
            }
          }
        }
        if (limit) {
          // the line across the plot, its label at the right end above it
          const v = limit.value;
          const line = v >= lo - dmu(2) && v <= hi + dmu(2);
          const label = v + dmu(fsl + 4) >= lo && v <= hi && hB >= xMax * Math.exp(-dh(limitW));
          if (line || label) c += 2;
        }
      }
      return c;
    };
    const lowerLeft = cost(false) < cost(true);
    const anchor = lowerLeft ? marks[0] : marks[count - 1];
    pts.data = [
      ...marks.map((m) => ({ value: [m.b.h_oe, m.b.mu_pct], label: { show: false } })),
      ...marks.map((m, k) => ({
        value: [anchor.b.h_oe, anchor.b.mu_pct],
        symbolSize: 0,
        label: {
          show: true,
          formatter: markText(m),
          position: lowerLeft ? 'left' : 'right',
          offset: lowerLeft ? [-4, 10 + k * lh] : [4, -10 - (count - 1 - k) * lh],
        },
      })),
    ];
    pts.z = 5;
  }
  return plainFontFamilies(opt);
}

/** The waveform as a table: one row per voltage vertex (both sides of every switching edge) with
 *  the current at that time, read off the current vertices. Empty for an invalid point. */
export function waveformCsv(w: Waveform): { header: string[]; rows: unknown[][] } {
  const header = ['t_us', 'iL_A', 'vL_V'];
  if (!w || !w.valid || w.t_us.length < 2) return { header, rows: [] };
  return { header, rows: w.tv_us.map((t, k) => [t, currentAt(w, t), w.v_v[k]]) };
}

/** Linear interpolation over the current vertices (exact at the vertices, which are the times of
 *  the voltage edges). */
function currentAt(w: Waveform, t: number): number {
  const ts = w.t_us;
  const is = w.i_a;
  if (t <= ts[0]) return is[0];
  for (let k = 1; k < ts.length; k++) {
    if (t <= ts[k]) {
      const dt = ts[k] - ts[k - 1];
      return dt > 0 ? is[k - 1] + ((is[k] - is[k - 1]) * (t - ts[k - 1])) / dt : is[k];
    }
  }
  return is[is.length - 1];
}
