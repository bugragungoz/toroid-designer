<script lang="ts">
  import { app, useCall } from '../lib/state.svelte';
  import type { LossSummary, Solution } from '../lib/types';
  import { tooltipStyle, type Palette, type Option } from '../lib/chart';
  import { fx } from '../lib/format';
  import Chart from '../components/Chart.svelte';
  import DataTable from '../components/DataTable.svelte';

  const q = useCall<LossSummary>(() =>
    app.design ? { cmd: 'losses', args: { design: app.design, converter: app.conv, opts: app.opts, op: app.op } } : null,
  );
  const L = $derived(q.data);
  const pts = $derived(
    L
      ? ([
          ['Buck worst ripple', L.buck_ripple],
          ['Boost max current', L.boost_current],
          ['Boost worst ripple', L.boost_ripple],
          ['Custom point', L.custom],
        ] as [string, Solution][]).filter(([, s]) => s.valid)
      : [],
  );

  const fields: [string, string, (s: Solution) => number | string, number][] = [
    ['Operating point', '', (s) => `${s.op.vin}→${s.op.vout} V`, 0],
    ['Mode', '', (s) => s.mode, 0],
    ['IL', 'A', (s) => s.il, 3],
    ['ΔI', 'A', (s) => s.di, 3],
    ['Ipk', 'A', (s) => s.ipk, 3],
    ['Irms', 'A', (s) => s.irms, 3],
    ['Leff', 'µH', (s) => s.l_uh, 2],
    ['Point K = ΔI/IL (info)', '', (s) => s.k, 3],
    ['ΔB p-p', 'G', (s) => s.delta_b_g, 1],
    ['Bpk', 'G', (s) => s.bpk_g, 1],
    ['Core loss density', 'mW/cm³', (s) => s.core_loss_mw_cm3, 1],
    ['P core', 'mW', (s) => s.p_core_mw, 1],
    ['Rdc', 'mΩ', (s) => s.rdc_ohm * 1e3, 2],
    ['P copper (DC)', 'mW', (s) => s.p_cu_mw, 1],
    ['P total', 'mW', (s) => s.p_total_mw, 1],
    ['ΔT', '°C', (s) => s.dt_c, 1],
    ['J', 'A/mm²', (s) => s.j_a_mm2, 2],
  ];

  const rows = $derived(
    fields.map(([n, u, f, d]) => [n + (u ? ` (${u})` : ''), ...pts.map(([, s]) => {
      const v = f(s);
      return typeof v === 'number' ? fx(v, d) : v;
    })]),
  );
  const csvRows = $derived(fields.map(([n, u, f]) => [n, u, ...pts.map(([, s]) => f(s))]));

  const checkRows = $derived(
    (L?.checks ?? []).map((c) => [
      c.label,
      fx(c.value, c.unit === 'passes' ? 0 : 3),
      `${c.rule === 'ge' ? '≥' : c.rule === 'lt' ? '<' : '≤'} ${fx(c.limit, c.unit === 'passes' ? 0 : 3)}`,
      c.unit,
      { text: c.pass ? 'PASS' : 'FAIL', cls: c.pass ? 'pass' : 'fail' },
      { text: c.at, cls: 'dim' },
    ]),
  );
  const checkCsv = $derived((L?.checks ?? []).map((c) => [c.label, c.value, c.rule, c.limit, c.unit, c.pass ? 'PASS' : 'FAIL', c.at]));

  function bars(p: Palette, t: boolean): Option | null {
    if (!pts.length) return null;
    const names = pts.map(([n]) => n);
    return {
      backgroundColor: p.bg,
      animation: false,
      textStyle: { fontFamily: p.font, color: p.fg },
      title: t ? { text: 'Inductor losses at the reference points', left: 'center', top: 6, textStyle: { color: p.fg, fontSize: p.fs + 2 } } : undefined,
      legend: { top: t ? 36 : 4, textStyle: { color: p.fg, fontSize: p.fs }, data: ['Core loss', 'Copper loss (DC)', 'ΔT'] },
      grid: { left: p.report ? 80 : 66, right: p.report ? 80 : 66, top: t ? 76 : 44, bottom: p.report ? 50 : 40 },
      tooltip: p.report ? undefined : { trigger: 'axis', ...tooltipStyle(p) },
      xAxis: { type: 'category', data: names, axisLabel: { color: p.fg, fontSize: p.fs }, axisLine: { lineStyle: { color: p.axis } } },
      yAxis: [
        { type: 'value', name: 'Loss (mW)', nameLocation: 'middle', nameGap: p.report ? 56 : 48, nameTextStyle: { color: p.fg, fontSize: p.fs + 1 }, axisLabel: { color: p.report ? p.fg : p.muted, fontSize: p.fs }, splitLine: { lineStyle: { color: p.grid } }, axisLine: { show: true, lineStyle: { color: p.axis } } },
        { type: 'value', name: 'ΔT (°C)', nameLocation: 'middle', nameGap: p.report ? 48 : 40, nameTextStyle: { color: p.fg, fontSize: p.fs + 1 }, axisLabel: { color: p.report ? p.fg : p.muted, fontSize: p.fs }, splitLine: { show: false }, axisLine: { show: true, lineStyle: { color: p.axis } } },
      ],
      series: [
        { name: 'Core loss', type: 'bar', stack: 'p', data: pts.map(([, s]) => +s.p_core_mw.toFixed(1)), itemStyle: { color: p.series[0] }, barWidth: '38%' },
        { name: 'Copper loss (DC)', type: 'bar', stack: 'p', data: pts.map(([, s]) => +s.p_cu_mw.toFixed(1)), itemStyle: { color: p.report ? '#9a9a9a' : '#6f757c' } },
        {
          name: 'ΔT', type: 'line', yAxisIndex: 1, data: pts.map(([, s]) => +s.dt_c.toFixed(2)), symbol: 'rect', symbolSize: 9,
          lineStyle: { color: p.accent, type: 'dashed', width: 1.5 }, itemStyle: { color: p.accent },
          markLine: { symbol: 'none', silent: true, data: [{ yAxis: app.conv.dt_max_c, label: { formatter: `ΔT limit ${app.conv.dt_max_c} °C`, color: p.limit, position: 'insideEndTop' }, lineStyle: { color: p.limit, type: 'dashed' } }] },
        },
      ],
    };
  }
</script>

{#if q.error}<p class="err">{q.error}</p>{/if}
{#if L}
  <div class="grid2">
    <DataTable title="Loss and temperature summary" header={['Quantity', ...pts.map(([n]) => n)]} {rows} csvRows={csvRows} />
    <div class="stack">
      <DataTable title="Acceptance" header={['Check', 'Value', 'Limit', 'Unit', 'Result', 'Worst case at']} rows={checkRows} csvRows={checkCsv} />
      <section class="info">
        <h3>Winding</h3>
        <div class="kv">
          <span>Passes (N × strands)</span><b>{L.winding.passes}</b>
          <span>Overall wire diameter</span><b>{fx(L.winding.overall_mm, 3)} mm</b>
          <span>Inner-circumference capacity (single layer)</span><b>{L.winding.inner_capacity}</b>
          <span>Datasheet single layer / full winding</span><b>{fx(L.winding.table_single_layer, 0)} / {fx(L.winding.table_full_winding, 0)}</b>
          <span>Window fill (overall area / WA)</span><b>{fx(L.winding.window_fill_pct, 1)} %</b>
          <span>MLT · wire length</span><b>{fx(L.winding.mlt_cm, 3)} cm · {fx(L.winding.length_m, 3)} m</b>
          <span>Copper area · Rdc @ {app.cuTemp} °C</span><b>{fx(L.winding.area_mm2, 3)} mm² · {fx(L.winding.rdc_ohm * 1e3, 2)} mΩ</b>
          <span>Skin depth @ fsw</span><b>{fx(L.winding.skin_depth_mm, 3)} mm {app.wire.diameter_mm > 2 * L.winding.skin_depth_mm ? '(strand > 2δ: AC resistance of the ripple is higher than Rdc)' : ''}</b>
        </div>
      </section>
    </div>
  </div>
  <div class="mt">
    <Chart title="Losses at reference points" build={bars} height={380}
      csv={() => ({ header: ['point', 'P_core_mW', 'P_cu_mW', 'P_total_mW', 'dT_C'], rows: pts.map(([n, s]) => [n, s.p_core_mw, s.p_cu_mw, s.p_total_mw, s.dt_c]) })}
      note="Core loss: Micrometals formula with Bpk = ΔB/2 from V·ton/(N·Ae) at fsw (sine-excitation fit, an approximation for triangular flux). Copper: Irms² · Rdc, AC resistance not included. ΔT = (P[mW]/SA[cm²])^0.833." />
  </div>
{/if}

<style>
  .stack {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  .info {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--r-box);
    padding: 10px 12px;
  }
  h3 {
    margin: 0 0 6px;
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  .kv {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 4px 16px;
    font-size: 12.5px;
  }
  .kv span {
    color: var(--fg-2);
  }
  .kv b {
    font: 500 12.5px var(--mono);
  }
  .mt {
    margin-top: 12px;
  }
  .err {
    color: var(--bad);
  }
</style>
