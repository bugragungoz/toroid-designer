<script lang="ts">
  import { app, useCall } from '../lib/state.svelte';
  import type { MapResult } from '../lib/types';
  import { tooltipStyle, type Palette, type Option } from '../lib/chart';
  import { fx } from '../lib/format';
  import Chart from '../components/Chart.svelte';
  import NumField from '../components/NumField.svelte';

  const metrics: { id: keyof MapResult | 'k_ratio'; label: string; unit: string; digits: number }[] = [
    { id: 'k', label: 'Point K = ΔI/IL (info)', unit: '', digits: 3 },
    { id: 'k_ratio', label: 'Point K / K limit (info; the check uses mode K)', unit: '', digits: 2 },
    { id: 'di', label: 'Ripple ΔI', unit: 'A', digits: 3 },
    { id: 'ipk', label: 'Peak current Ipk', unit: 'A', digits: 2 },
    { id: 'il', label: 'Average inductor current IL', unit: 'A', digits: 2 },
    { id: 'h_oe', label: 'Magnetizing force H', unit: 'Oe', digits: 1 },
    { id: 'mu_pct', label: 'Permeability %µ', unit: '%', digits: 1 },
    { id: 'l_uh', label: 'Effective inductance Leff', unit: 'µH', digits: 1 },
    { id: 'bpk_g', label: 'Peak AC flux density Bpk', unit: 'G', digits: 0 },
    { id: 'p_core_mw', label: 'Core loss', unit: 'mW', digits: 0 },
    { id: 'p_cu_mw', label: 'Copper loss (DC)', unit: 'mW', digits: 0 },
    { id: 'p_total_mw', label: 'Total loss', unit: 'mW', digits: 0 },
    { id: 'dt_c', label: 'Temperature rise ΔT', unit: '°C', digits: 1 },
  ];

  let iout = $state(app.conv.iout_max);
  const q = useCall<MapResult>(
    () =>
      app.design
        ? {
            cmd: 'map',
            args: {
              design: app.design, converter: app.conv, opts: app.opts, iout,
              grid: { n_vin: Math.round(app.mapRes * 0.7), n_vout: app.mapRes },
            },
          }
        : null,
    50,
  );
  const m = $derived(q.data);
  const metric = $derived(metrics.find((x) => x.id === app.mapMetric) ?? metrics[0]);

  function values(r: MapResult): number[] {
    if (metric.id === 'k_ratio') return r.k.map((k, i) => k / (r.boost[i] ? app.conv.k_boost_max : app.conv.k_buck_max));
    return r[metric.id as keyof MapResult] as number[];
  }

  function build(p: Palette, t: boolean): Option | null {
    const r = m;
    if (!r) return null;
    const v = values(r);
    const nx = r.vin.length;
    const data: [number, number, number | '-'][] = [];
    let lo = Infinity;
    let hi = -Infinity;
    r.vout.forEach((_, iy) =>
      r.vin.forEach((_, ix) => {
        const val = v[iy * nx + ix];
        const same = Math.abs(r.vin[ix] - r.vout[iy]) < 1e-9;
        if (Number.isFinite(val) && !same && r.valid[iy * nx + ix]) {
          lo = Math.min(lo, val);
          hi = Math.max(hi, val);
          data.push([ix, iy, val]);
        } else data.push([ix, iy, '-']);
      }),
    );
    // Vin = Vout boundary drawn on hidden value axes aligned with the category bands.
    const dx = r.vin.length > 1 ? r.vin[1] - r.vin[0] : 1;
    const dy = r.vout.length > 1 ? r.vout[1] - r.vout[0] : 1;
    const xr = [r.vin[0] - dx / 2, r.vin[nx - 1] + dx / 2];
    const yr = [r.vout[0] - dy / 2, r.vout[r.vout.length - 1] + dy / 2];
    const b0 = Math.max(xr[0], yr[0]);
    const b1 = Math.min(xr[1], yr[1]);
    const boundary: [number, number][] = b1 > b0 ? [[b0, b0], [b1, b1]] : [];
    const ratio = metric.id === 'k_ratio';
    const title = `${metric.label}${metric.unit ? ' (' + metric.unit + ')' : ''}, Iout ${fx(iout, 2)} A`;
    return {
      backgroundColor: p.bg,
      animation: false,
      textStyle: { fontFamily: p.font, color: p.fg },
      title: t ? { text: title, left: 'center', top: 6, textStyle: { color: p.fg, fontSize: p.fs + 2, fontFamily: p.font } } : undefined,
      grid: { left: p.report ? 80 : 66, right: p.report ? 120 : 104, top: t ? 46 : 16, bottom: p.report ? 64 : 54 },
      tooltip: p.report
        ? undefined
        : {
            ...tooltipStyle(p),
            formatter: (x: { value: [number, number, number | '-'] }) => {
              const [ix, iy, val] = x.value;
              const i = iy * nx + ix;
              return `Vin ${fx(r.vin[ix], 2)} V, Vout ${fx(r.vout[iy], 2)} V<br/>${r.boost[i] ? 'boost' : 'buck'}, IL ${fx(r.il[i], 3)} A<br/>${metric.label}: <b>${typeof val === 'number' ? fx(val, metric.digits) : '-'}</b> ${metric.unit}`;
            },
          },
      xAxis: [{
        type: 'category',
        data: r.vin.map((x) => x.toFixed(1)),
        name: 'Input voltage Vin (V)',
        nameLocation: 'middle',
        nameGap: p.report ? 40 : 32,
        nameTextStyle: { color: p.fg, fontSize: p.fs + 1 },
        axisLabel: { color: p.report ? p.fg : p.muted, fontSize: p.fs, interval: Math.max(0, Math.round(nx / 8) - 1) },
        axisLine: { lineStyle: { color: p.axis } },
        splitArea: { show: false },
      },
      { type: 'value', min: xr[0], max: xr[1], show: false }],
      yAxis: [{
        type: 'category',
        data: r.vout.map((x) => x.toFixed(1)),
        name: 'Output voltage Vout (V)',
        nameLocation: 'middle',
        nameGap: p.report ? 52 : 44,
        nameTextStyle: { color: p.fg, fontSize: p.fs + 1 },
        axisLabel: { color: p.report ? p.fg : p.muted, fontSize: p.fs, interval: Math.max(0, Math.round(r.vout.length / 10) - 1) },
        axisLine: { lineStyle: { color: p.axis } },
      }, { type: 'value', min: yr[0], max: yr[1], show: false }],
      visualMap: ratio
        ? {
            type: 'piecewise',
            dimension: 2,
            right: 6,
            top: 'middle',
            pieces: [
              { lt: 0.8, label: '< 0.8', color: p.ramp[1] },
              { gte: 0.8, lt: 1.0, label: '0.8 – 1.0', color: p.ramp[3] },
              { gte: 1.0, label: '> limit', color: p.limit },
            ],
            textStyle: { color: p.fg, fontSize: p.fs - 1 },
          }
        : {
            type: 'continuous',
            dimension: 2,
            min: Number.isFinite(lo) ? lo : 0,
            max: Number.isFinite(hi) ? hi : 1,
            right: 6,
            top: 'middle',
            itemHeight: 240,
            calculable: false,
            precision: metric.digits,
            inRange: { color: p.ramp },
            text: [`${fx(hi, metric.digits)} ${metric.unit}`, `${fx(lo, metric.digits)}`],
            textStyle: { color: p.fg, fontSize: p.fs - 1 },
          },
      series: [
        { type: 'heatmap', data, progressive: 0, emphasis: { disabled: true }, animation: false },
        {
          type: 'line',
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: boundary,
          showSymbol: false,
          silent: true,
          lineStyle: { color: p.fg, type: 'dashed', width: 1.5 },
          endLabel: { show: true, formatter: 'Vin = Vout', color: p.fg, fontSize: p.fs - 1 },
          animation: false,
          tooltip: { show: false },
        },
      ],
    };
  }

  function csv() {
    const r = m;
    if (!r) return null;
    const v = values(r);
    const nx = r.vin.length;
    return {
      header: ['Vin_V', 'Vout_V', 'mode', 'IL_A', `${metric.id}${metric.unit ? '_' + metric.unit : ''}`],
      rows: r.vout.flatMap((vo, iy) => r.vin.map((vi, ix) => [vi, vo, r.valid[iy * nx + ix] ? (r.boost[iy * nx + ix] ? 'boost' : 'buck') : 'outside topology', r.il[iy * nx + ix], r.valid[iy * nx + ix] ? v[iy * nx + ix] : null])),
    };
  }
</script>

<div class="ctrl">
  <label class="sel">
    <span>Metric</span>
    <select bind:value={app.mapMetric}>
      {#each metrics as x}<option value={x.id}>{x.label}</option>{/each}
    </select>
  </label>
  <div class="w"><NumField label="Iout" unit="A" bind:value={iout} min={0.05} max={app.conv.iout_max} step={0.05} slider={false} /></div>
  <div class="w"><NumField label="Resolution" bind:value={app.mapRes} min={11} max={121} step={2} slider={false} /></div>
  <span class="muted">Output current is limited by Pmax = {app.conv.p_max} W. The Vin = Vout diagonal is the buck/boost boundary.</span>
</div>
{#if q.error}<p class="err">{q.error}</p>{/if}
<Chart title="Vin–Vout map · {metric.label}" {build} {csv} height={560} />

<style>
  .ctrl {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-bottom: 10px;
    font-size: 12.5px;
  }
  .sel {
    display: flex;
    gap: 8px;
    align-items: center;
    color: var(--fg-2);
  }
  .w {
    width: 170px;
  }
  .err {
    color: var(--bad);
  }
</style>
