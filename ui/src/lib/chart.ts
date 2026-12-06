// ECharts option builders with two looks: on-screen (dark) and report (white).

import * as echarts from 'echarts/core';
import { LineChart, HeatmapChart, ScatterChart, BarChart } from 'echarts/charts';
import {
  GridComponent, LegendComponent, TooltipComponent, MarkLineComponent, MarkPointComponent,
  VisualMapComponent, TitleComponent, DataZoomComponent,
} from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import type { EChartsCoreOption } from 'echarts/core';

echarts.use([
  LineChart, HeatmapChart, ScatterChart, BarChart, GridComponent, LegendComponent, TooltipComponent,
  MarkLineComponent, MarkPointComponent, VisualMapComponent, TitleComponent, DataZoomComponent, SVGRenderer,
]);

export { echarts };
export type Option = EChartsCoreOption;

export interface Palette {
  report: boolean;
  bg: string;
  fg: string;
  muted: string;
  grid: string;
  axis: string;
  series: string[];
  dash: (string | number[])[];
  accent: string;
  limit: string;
  font: string;
  fs: number;
  ramp: string[];
}

export const screenPalette: Palette = {
  report: false,
  bg: 'transparent',
  fg: '#d9dadc',
  muted: '#8a8f96',
  grid: '#24272b',
  axis: '#4a4f56',
  series: ['#f2f2f2', '#9da3aa', '#cfcfcf', '#6f757c', '#e0e0e0', '#7f858c'],
  dash: ['solid', [7, 4], [2, 3], [9, 3, 2, 3], 'solid', [7, 4]],
  accent: '#d8b06a',
  limit: '#d8b06a',
  font: "Inter, 'Segoe UI', system-ui, sans-serif",
  fs: 12,
  ramp: ['#101113', '#2b2f34', '#555b62', '#8d939a', '#c6cacf', '#f4f4f4'],
};

const bugraDark: Palette = {
  report: false,
  bg: 'transparent',
  fg: '#f4f1ec',
  muted: '#a29b91',
  grid: 'rgba(244,241,236,0.07)',
  axis: '#5d574f',
  series: ['#f4f1ec', '#3ddc84', '#8ab8e8', '#d9b77e', '#a29b91', '#c49be0'],
  dash: ['solid', 'solid', [7, 4], [2, 3], [9, 3, 2, 3], [7, 4]],
  accent: '#3ddc84',
  limit: '#e8705a',
  font: "'Geist Sans', Geist, system-ui, sans-serif",
  fs: 12,
  ramp: ['#131110', '#1e2b22', '#1f5a3a', '#2ea866', '#3ddc84', '#d8f8e5'],
};

const bugraLight: Palette = {
  report: false,
  bg: 'transparent',
  fg: '#131110',
  muted: '#5f5850',
  grid: 'rgba(19,17,16,0.08)',
  axis: '#7a7369',
  series: ['#131110', '#1a8f4f', '#1a5a94', '#a8641c', '#5f5850', '#7a3fa0'],
  dash: ['solid', 'solid', [7, 4], [2, 3], [9, 3, 2, 3], [7, 4]],
  accent: '#086b37',
  limit: '#a63a25',
  font: "'Geist Sans', Geist, system-ui, sans-serif",
  fs: 12,
  ramp: ['#ffffff', '#d9efe1', '#9fd9b6', '#3ddc84', '#1a8f4f', '#064d28'],
};

export type ThemeId = 'bugra' | 'bugra-light' | 'mono';

/** On-screen chart palette for the active UI theme. */
export function paletteFor(theme: ThemeId): Palette {
  if (theme === 'mono') return screenPalette;
  return theme === 'bugra-light' ? bugraLight : bugraDark;
}

/** Background of the theme, used when a dark-style export needs a solid page. */
export const themeBg: Record<ThemeId, string> = { bugra: '#131110', 'bugra-light': '#f6f3ee', mono: '#0d0e10' };

/** Tooltip style matching the theme. */
export function tooltipStyle(p: Palette) {
  const light = p.fg === '#131110';
  return {
    backgroundColor: light ? '#ffffff' : p.fg === '#f4f1ec' ? '#24211e' : '#17191c',
    borderColor: light ? 'rgba(19,17,16,0.2)' : p.fg === '#f4f1ec' ? 'rgba(244,241,236,0.18)' : '#33373c',
    textStyle: { color: p.fg, fontSize: 12, fontFamily: "'JetBrains Mono', Consolas, monospace" },
  };
}

export const reportPalette: Palette = {
  report: true,
  bg: '#ffffff',
  fg: '#111111',
  muted: '#444444',
  grid: '#e2e2e2',
  axis: '#222222',
  series: ['#000000', '#2f6db5', '#555555', '#b5452f', '#777777', '#2f8a5a'],
  dash: ['solid', [8, 4], [2, 3], [10, 3, 2, 3], 'solid', [8, 4]],
  accent: '#b5452f',
  limit: '#c0392b',
  font: 'Arial, Helvetica, sans-serif',
  fs: 15,
  ramp: ['#ffffff', '#d9d9d9', '#a6a6a6', '#737373', '#404040', '#0d0d0d'],
};

export interface Ln {
  name: string;
  data: [number, number][];
  style?: number;
  width?: number;
  color?: string;
  symbol?: boolean;
  yAxis?: number;
  step?: boolean;
}
export interface Ref {
  value: number;
  label: string;
  kind?: 'limit' | 'mark';
}
export interface Pt {
  x: number;
  y: number;
  label: string;
}

export interface LineSpec {
  title?: string;
  xName: string;
  yName: string;
  y2Name?: string;
  xLog?: boolean;
  xMin?: number;
  xMax?: number;
  yMin?: number;
  yMax?: number;
  y2Min?: number;
  y2Max?: number;
  series: Ln[];
  vlines?: Ref[];
  hlines?: Ref[];
  points?: Pt[];
  legend?: 'top' | 'inside' | 'bottomleft' | 'right' | 'auto';
}

function axisCommon(p: Palette) {
  return {
    nameLocation: 'middle' as const,
    nameTextStyle: { color: p.fg, fontSize: p.fs + 1, fontFamily: p.font },
    axisLine: { show: true, lineStyle: { color: p.axis, width: p.report ? 1.2 : 1 } },
    axisTick: { show: true, lineStyle: { color: p.axis } },
    axisLabel: { color: p.report ? p.fg : p.muted, fontSize: p.fs, fontFamily: p.font },
    splitLine: { show: true, lineStyle: { color: p.grid, width: 1 } },
    minorSplitLine: { show: false },
  };
}

function legendOf(p: Palette, names: string[], pos: string, titled: boolean) {
  const inside = pos === 'inside' || pos === 'bottomleft';
  const l: Record<string, unknown> = {
    show: names.length > 0,
    data: names,
    textStyle: { color: p.fg, fontSize: p.fs, fontFamily: p.font },
    itemWidth: 30,
    itemHeight: 10,
    itemGap: 8,
    padding: [6, 8],
  };
  if (pos === 'right') {
    Object.assign(l, {
      type: 'scroll',
      orient: 'vertical',
      right: 6,
      top: 'middle',
      width: 190,
      formatter: (n: string) => (n.length > 30 ? n.slice(0, 29) + '…' : n),
      pageTextStyle: { color: p.muted },
    });
    return l;
  }
  if (inside) {
    Object.assign(l, {
      orient: 'vertical',
      ...(pos === 'bottomleft'
        ? { left: p.report ? 100 : 84, bottom: p.report ? 80 : 68 }
        : { right: p.report ? 40 : 34, top: titled ? 50 : 20 }),
      backgroundColor: p.report ? 'rgba(255,255,255,0.92)' : p.fg === '#131110' ? 'rgba(255,255,255,0.9)' : 'rgba(19,17,16,0.85)',
      borderColor: p.grid,
      borderWidth: 1,
    });
  } else {
    Object.assign(l, { orient: 'horizontal', left: 'center', top: titled ? 36 : 4 });
  }
  return l;
}

export function lineOption(p: Palette, s: LineSpec, withTitle = false): Option {
  const refLines = [
    ...(s.vlines ?? []).map((r, i) => ({
      xAxis: r.value,
      label: {
        formatter: r.label,
        color: r.kind === 'mark' ? p.fg : p.limit,
        fontSize: p.fs - 1,
        fontFamily: p.font,
        position: i % 2 ? 'insideStartTop' : 'insideEndTop',
      },
      lineStyle: { color: r.kind === 'mark' ? p.muted : p.limit, type: 'dashed', width: p.report ? 1.4 : 1 },
    })),
    ...(s.hlines ?? []).map((r, i) => ({
      yAxis: r.value,
      label: {
        formatter: r.label,
        color: r.kind === 'mark' ? p.fg : p.limit,
        fontSize: p.fs - 1,
        fontFamily: p.font,
        position: i % 2 ? 'insideEndBottom' : 'insideEndTop',
      },
      lineStyle: { color: r.kind === 'mark' ? p.muted : p.limit, type: 'dashed', width: p.report ? 1.4 : 1 },
    })),
  ];
  const series: unknown[] = s.series.map((ln, i) => ({
    type: 'line',
    name: ln.name,
    data: ln.data,
    yAxisIndex: ln.yAxis ?? 0,
    showSymbol: !!ln.symbol,
    symbol: 'circle',
    symbolSize: p.report ? 6 : 5,
    step: ln.step ? 'middle' : false,
    lineStyle: {
      color: ln.color ?? p.series[(ln.style ?? i) % p.series.length],
      type: p.dash[(ln.style ?? i) % p.dash.length],
      width: ln.width ?? (p.report ? 2.2 : 1.8),
    },
    itemStyle: { color: ln.color ?? p.series[(ln.style ?? i) % p.series.length] },
    emphasis: { disabled: true },
    animation: false,
    markLine:
      i === 0 && refLines.length
        ? { symbol: 'none', silent: true, data: refLines, animation: false }
        : undefined,
  }));
  if (s.points?.length) {
    series.push({
      type: 'scatter',
      name: '_points',
      data: s.points.map((q) => ({ value: [q.x, q.y], label: { show: true, formatter: q.label } })),
      symbolSize: p.report ? 8 : 7,
      itemStyle: { color: p.report ? '#ffffff' : p.ramp[0], borderColor: p.accent, borderWidth: 2 },
      label: { position: 'right', color: p.fg, fontSize: p.fs - 1, fontFamily: p.font },
      animation: false,
      tooltip: { show: false },
    });
  }
  const yAxes: unknown[] = [
    { type: 'value', name: s.yName, nameGap: p.report ? 52 : 44, min: s.yMin, max: s.yMax, scale: s.yMin === undefined, ...axisCommon(p) },
  ];
  if (s.y2Name) {
    yAxes.push({
      type: 'value', name: s.y2Name, nameGap: p.report ? 52 : 44, min: s.y2Min, max: s.y2Max, scale: s.y2Min === undefined,
      ...axisCommon(p), splitLine: { show: false },
    });
  }
  const legendNames = s.series.map((l) => l.name).filter((n) => !n.startsWith('_'));
  const legendPos = s.legend === 'auto' || s.legend === undefined ? (legendNames.length > 4 ? 'right' : 'top') : s.legend;
  const rightPad = legendPos === 'right' ? 220 : 0;
  return {
    backgroundColor: p.bg,
    animation: false,
    textStyle: { fontFamily: p.font, color: p.fg },
    title: withTitle && s.title
      ? { text: s.title, left: 'center', top: 6, textStyle: { color: p.fg, fontSize: p.fs + 2, fontFamily: p.font, fontWeight: 'bold' } }
      : undefined,
    grid: {
      left: p.report ? 84 : 70,
      right: rightPad + (s.y2Name ? (p.report ? 84 : 70) : p.report ? 30 : 24),
      top: (withTitle && s.title ? 40 : 14) + (legendPos !== 'top' ? 0 : p.report ? 34 : 30),
      bottom: p.report ? 64 : 54,
    },
    legend: legendOf(p, legendNames, legendPos, withTitle && !!s.title),
    tooltip: p.report
      ? undefined
      : {
          trigger: 'axis',
          ...tooltipStyle(p),
          axisPointer: { type: 'line', lineStyle: { color: p.axis } },
          valueFormatter: (v: unknown) => (typeof v === 'number' ? (+v.toPrecision(4)).toString() : String(v)),
        },
    xAxis: {
      type: s.xLog ? 'log' : 'value',
      name: s.xName,
      nameGap: p.report ? 40 : 32,
      min: s.xMin,
      max: s.xMax,
      logBase: 10,
      ...axisCommon(p),
      minorSplitLine: s.xLog ? { show: true, lineStyle: { color: p.grid, opacity: 0.55 } } : { show: false },
      minorTick: s.xLog ? { show: true, splitNumber: 9 } : { show: false },
    },
    yAxis: yAxes,
    series,
  };
}

/** Renders an option to a standalone SVG string (report-quality export). */
export function renderSvg(option: Option, width: number, height: number): string {
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height });
  chart.setOption(option);
  const svg = chart.renderToSVGString();
  chart.dispose();
  return svg;
}

/** Rasterizes an SVG string to PNG bytes at the given scale. */
export async function svgToPng(svg: string, width: number, height: number, scale: number, bg: string): Promise<Uint8Array> {
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d')!;
  if (bg && bg !== 'transparent') {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('PNG encode failed'))), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}
