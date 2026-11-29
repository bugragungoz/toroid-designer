<script lang="ts">
  import { onMount } from 'svelte';
  import { echarts, renderSvg, svgToPng, paletteFor, themeBg, reportPalette, type Option, type Palette } from '../lib/chart';
  import { app } from '../lib/state.svelte';
  import { exportFile, quickExportOn } from '../lib/export';
  import { toCsv } from '../lib/format';
  import { notify } from '../lib/notify.svelte';

  let {
    title,
    build,
    csv,
    height = 380,
    note = '',
  }: {
    title: string;
    build: (p: Palette, withTitle: boolean) => Option | null;
    csv?: () => { header: string[]; rows: unknown[][] } | null;
    height?: number;
    note?: string;
  } = $props();

  let el: HTMLDivElement;
  let chart: echarts.ECharts | null = null;

  onMount(() => {
    chart = echarts.init(el, null, { renderer: 'svg' });
    const ro = new ResizeObserver(() => chart?.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart?.dispose();
      chart = null;
    };
  });

  $effect(() => {
    const opt = build(paletteFor(app.theme), false);
    if (chart && opt) chart.setOption(opt, { notMerge: true, lazyUpdate: true });
  });

  const where = $derived(quickExportOn() ? `Save to ${app.outDir} as` : 'Export');

  function exportOption(): { opt: Option; p: Palette } | null {
    const look = app.exportLook;
    const t = look === 'screen' ? app.theme : look;
    const p = t === 'report' ? reportPalette : { ...paletteFor(t), bg: themeBg[t] };
    const opt = build(p, app.exportTitle);
    return opt ? { opt, p } : null;
  }

  async function doSvg() {
    const e = exportOption();
    if (!e) return;
    const svg = renderSvg(e.opt, app.exportW, app.exportH);
    const path = await exportFile(title, 'svg', svg);
    if (path) notify(`Saved ${path}`);
  }

  async function doPng() {
    const e = exportOption();
    if (!e) return;
    const svg = renderSvg(e.opt, app.exportW, app.exportH);
    const png = await svgToPng(svg, app.exportW, app.exportH, app.pngScale, e.p.bg);
    const path = await exportFile(title, 'png', png);
    if (path) notify(`Saved ${path}`);
  }

  async function doCsv() {
    const t = csv?.();
    if (!t) return;
    const path = await exportFile(title, 'csv', toCsv(t.header, t.rows));
    if (path) notify(`Saved ${path}`);
  }
</script>

<figure class="chart">
  <header>
    <div class="cap">{title}</div>
    <div class="actions">
      <button class="ghost" onclick={doSvg} title="{where} SVG, {app.exportW}x{app.exportH}, {app.exportLook} style">SVG</button>
      <button class="ghost" onclick={doPng} title="{where} PNG, {app.pngScale}x">PNG</button>
      {#if csv}<button class="ghost" onclick={doCsv} title="{where} the data as CSV">CSV</button>{/if}
    </div>
  </header>
  <div bind:this={el} class="canvas" style:height="{height}px"></div>
  {#if note}<p class="note">{note}</p>{/if}
</figure>

<style>
  .chart {
    margin: 0;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--r-box);
    padding: 10px 12px 8px;
    min-width: 0;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 4px;
  }
  .cap {
    font-size: 12px;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  .actions {
    display: flex;
    gap: 4px;
  }
  .canvas {
    width: 100%;
  }
  .note {
    margin: 4px 0 0;
    font-size: 11.5px;
    color: var(--muted);
  }
</style>
