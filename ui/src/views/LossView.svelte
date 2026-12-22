<script lang="ts">
  import { app, useCall } from '../lib/state.svelte';
  import type { LossSummary, Solution } from '../lib/types';
  import { tooltipStyle, type Palette, type Option } from '../lib/chart';
  import { fx, milli, plotted, wholeTurns } from '../lib/format';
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
    ['Peak AC flux Bpk = ΔB/2', 'G', (s) => s.bpk_g, 1],
    ['Core loss density', 'mW/cm³', (s) => s.core_loss_mw_cm3, 1],
    ['P core', 'mW', (s) => s.p_core_mw, 1],
    ['Copper temperature', '°C', (s) => s.cu_temp_c, 1],
    ['Rdc at copper temperature', 'mΩ', (s) => milli(s.rdc_ohm), 2],
    ['Rac / Rdc for the ripple', '', (s) => s.rac_rdc, 2],
    ['P copper', 'mW', (s) => s.p_cu_mw, 1],
    ['of it from the ripple', 'mW', (s) => s.p_cu_ac_mw, 1],
    ['P total', 'mW', (s) => s.p_total_mw, 1],
    ['ΔT', '°C', (s) => s.dt_c, 1],
    ['Core temperature = ambient + ΔT', '°C', (s) => s.t_core_c, 1],
    ['J', 'A/mm²', (s) => s.j_a_mm2, 2],
  ];

  const rows = $derived(
    fields.map(([n, u, f, d]) => [n + (u ? ` (${u})` : ''), ...pts.map(([, s]) => {
      const v = f(s);
      return typeof v === 'number' ? fx(v, d) : v;
    })]),
  );
  const csvRows = $derived(fields.map(([n, u, f]) => [n, u, ...pts.map(([, s]) => f(s))]));

  const UNIT: Record<string, string> = { C: '°C', 'A/mm2': 'A/mm²' };
  const RULE: Record<string, string> = { ge: '≥', lt: '<', le: '≤' };
  /** Limit column: the rule and limit, or for an information row what its threshold means. */
  function limitText(c: LossSummary['checks'][number]): string {
    const d = c.unit === 'passes' ? 0 : 3;
    if (c.rule !== 'info') return `${RULE[c.rule] ?? '≤'} ${fx(c.limit, d)}`;
    if (!Number.isFinite(c.limit)) return '-';
    if (c.id === 'fit_inner') return `${fx(c.limit, 0)} per layer`;
    if (c.id === 't_core') return `aging from ${fx(c.limit, 0)}`;
    if (c.id === 'core_cu') return `≤ ${fx(c.limit, 0)} advised`;
    return fx(c.limit, d);
  }
  const result = (c: LossSummary['checks'][number]) => (c.rule === 'info' ? 'INFO' : c.pass ? 'PASS' : 'FAIL');
  const checkRows = $derived(
    (L?.checks ?? []).map((c) => [
      c.label,
      fx(c.value, c.unit === 'passes' ? 0 : 3),
      limitText(c),
      UNIT[c.unit] ?? c.unit,
      { text: result(c), cls: c.rule === 'info' ? 'dim' : c.pass ? 'pass' : 'fail' },
      { text: c.at, cls: 'dim' },
    ]),
  );
  const checkCsv = $derived(
    (L?.checks ?? []).map((c) => [c.label, c.value, c.rule, c.limit, UNIT[c.unit] ?? c.unit, result(c), c.at, c.note ?? '']),
  );
  /** Remarks of the information checks that reached their threshold. */
  const checkNotes = $derived((L?.checks ?? []).filter((c) => c.note));

  /** A point whose copper loss and rise have finite values. Without a steady state the engine
   *  sends them as null (infinite): such a point gets no bars, not a core-loss bar alone. */
  const settled = (s: Solution) => Number.isFinite(s.p_total_mw) && Number.isFinite(s.dt_c);
  const unsettled = $derived(pts.filter(([, s]) => !settled(s)).map(([n]) => n));

  function bars(p: Palette, t: boolean): Option | null {
    if (!pts.length) return null;
    const names = pts.map(([n]) => n);
    const bar = (s: Solution, v: number, digits: number) => (settled(s) ? plotted(v, 1, digits) : NaN);
    return {
      backgroundColor: p.bg,
      animation: false,
      textStyle: { fontFamily: p.font, color: p.fg },
      title: t ? { text: 'Inductor losses at the reference points', left: 'center', top: 6, textStyle: { color: p.fg, fontSize: p.fs + 2 } } : undefined,
      legend: { top: t ? 36 : 4, textStyle: { color: p.fg, fontSize: p.fs }, data: ['Core loss', 'Copper loss', 'ΔT'] },
      grid: { left: p.report ? 80 : 66, right: p.report ? 80 : 66, top: t ? 76 : 44, bottom: p.report ? 50 : 40 },
      tooltip: p.report ? undefined : { trigger: 'axis', ...tooltipStyle(p) },
      xAxis: { type: 'category', data: names, axisLabel: { color: p.fg, fontSize: p.fs }, axisLine: { lineStyle: { color: p.axis } } },
      yAxis: [
        { type: 'value', name: 'Loss (mW)', nameLocation: 'middle', nameGap: p.report ? 56 : 48, nameTextStyle: { color: p.fg, fontSize: p.fs + 1 }, axisLabel: { color: p.report ? p.fg : p.muted, fontSize: p.fs }, splitLine: { lineStyle: { color: p.grid } }, axisLine: { show: true, lineStyle: { color: p.axis } } },
        { type: 'value', name: 'ΔT (°C)', nameLocation: 'middle', nameGap: p.report ? 48 : 40, nameTextStyle: { color: p.fg, fontSize: p.fs + 1 }, axisLabel: { color: p.report ? p.fg : p.muted, fontSize: p.fs }, splitLine: { show: false }, axisLine: { show: true, lineStyle: { color: p.axis } } },
      ],
      series: [
        { name: 'Core loss', type: 'bar', stack: 'p', data: pts.map(([, s]) => bar(s, s.p_core_mw, 1)), itemStyle: { color: p.series[0] }, barWidth: '38%' },
        { name: 'Copper loss', type: 'bar', stack: 'p', data: pts.map(([, s]) => bar(s, s.p_cu_mw, 1)), itemStyle: { color: p.report ? '#9a9a9a' : '#6f757c' } },
        {
          name: 'ΔT', type: 'line', yAxisIndex: 1, data: pts.map(([, s]) => bar(s, s.dt_c, 2)), symbol: 'rect', symbolSize: 9,
          lineStyle: { color: p.accent, type: 'dashed', width: 1.5 }, itemStyle: { color: p.accent },
          markLine: { symbol: 'none', silent: true, data: [{ yAxis: app.conv.dt_max_c, label: { formatter: `ΔT limit ${app.conv.dt_max_c} °C`, color: p.limit, position: 'insideEndTop' }, lineStyle: { color: p.limit, type: 'dashed' } }] },
        },
      ],
    };
  }
</script>

{#if q.error}<p class="err">{q.error}</p>{/if}
{#if L}
  <DataTable
      title="Loss and temperature summary"
      header={['Quantity', ...pts.map(([n]) => n)]}
      {rows}
      {csvRows}
      csvHeader={['Quantity', 'Unit', ...pts.map(([n]) => n)]}
    compact
    />
  <div class="two mt">
    <div class="stack">
      <DataTable
        title="Acceptance"
        header={['Check', 'Value', 'Limit', 'Unit', 'Result', 'Worst case at']}
        rows={checkRows}
        csvRows={checkCsv}
        csvHeader={['Check', 'Value', 'Rule', 'Limit', 'Unit', 'Result', 'Worst case at', 'Note']}
      />
      {#each checkNotes as c (c.id)}
        <p class="note"><b>{c.label}:</b> {c.note}</p>
      {/each}
    </div>
      <section class="info">
        <h3>Winding</h3>
        <div class="kv">
          <span>Passes (N × strands)</span><b>{L.winding.passes}</b>
          <span>Overall wire diameter</span><b>{fx(L.winding.overall_mm, 3)} mm</b>
          <span>Inner-circumference capacity (single layer)</span><b>{L.winding.inner_capacity}</b>
          <span>Winding table: single layer / full winding</span><b>{fx(wholeTurns(L.winding.table_single_layer), 0)} / {fx(wholeTurns(L.winding.table_full_winding), 0)}</b>
          <span>Window fill (overall area / WA)</span><b>{fx(L.winding.window_fill_pct, 1)} %</b>
          <span>MLT · wire length</span><b>{fx(L.winding.mlt_cm, 3)} cm · {fx(L.winding.length_m, 3)} m</b>
          <span>Copper area · Rdc @ {L.winding.rdc_temp_c} °C</span><b>{fx(L.winding.area_mm2, 3)} mm² · {fx(milli(L.winding.rdc_ohm), 2)} mΩ</b>
          <span>Skin depth @ fsw, {L.winding.rdc_temp_c} °C</span><b>{fx(L.winding.skin_depth_mm, 3)} mm {app.wire.diameter_mm > 2 * L.winding.skin_depth_mm ? '(strand > 2δ)' : ''}</b>
        </div>
      </section>
  </div>
  <div class="mt">
    <Chart title="Losses at reference points" build={bars} height={380}
      csv={() => ({ header: ['point', 'P_core_mW', 'P_cu_mW', 'P_total_mW', 'dT_C'], rows: pts.map(([n, s]) => [n, s.p_core_mw, s.p_cu_mw, s.p_total_mw, s.dt_c]) })}
      note={(app.acLoss
        ? 'Core loss: Micrometals formula at Bpk = ΔB/2, its eddy-current term scaled to the triangular flux at the duty cycle. Copper: (IL² + ΔI²/12 · Rac/Rdc) · Rdc(T), Rac/Rdc from Dowell. '
        : 'Core loss: Micrometals formula at Bpk = ΔB/2 (sine fit). Copper: Irms² · Rdc(T), without AC resistance. ') +
        'ΔT = (P[mW]/SA[cm²])^0.833.' +
        (unsettled.length ? ` No bars for ${unsettled.join(', ')}: no steady state in the model (infinite copper loss and rise).` : '')} />
  </div>
{/if}

<style>
  .two {
    display: grid;
    gap: 12px;
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
  }
  @media (min-width: 1700px) {
    .two {
      grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr);
    }
  }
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
  .note {
    margin: 0;
    padding: 6px 10px;
    border-left: 2px solid var(--info);
    font-size: 12px;
    line-height: 1.45;
    color: var(--fg-2);
  }
  .note b {
    font-weight: 500;
    color: var(--fg);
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
