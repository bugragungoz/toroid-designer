<script lang="ts">
  import { app, useCall } from '../lib/state.svelte';
  import type { SweepRow } from '../lib/types';
  import { lineOption, type Palette } from '../lib/chart';
  import { fx, milli, plotted, runs, within } from '../lib/format';
  import Chart from '../components/Chart.svelte';
  import DataTable from '../components/DataTable.svelte';
  import NumField from '../components/NumField.svelte';

  const q = useCall<SweepRow[]>(
    () =>
      app.design
        ? {
            cmd: 'sweep_turns',
            args: {
              design: app.design, converter: app.conv, opts: app.opts,
              n_min: Math.min(app.sweepMin, app.sweepMax), n_max: Math.max(app.sweepMin, app.sweepMax),
            },
          }
        : null,
    60,
  );
  const rows = $derived(q.data ?? []);
  /** Turns with operating points (a mode K) whose worst-case loss or rise has no finite value
   *  (infinite, sent as null): the chart leaves a gap there. */
  const unsettled = $derived(
    rows
      .filter((r) => (Number.isFinite(r.k_buck) || Number.isFinite(r.k_boost)) && !(Number.isFinite(r.p_total_max_mw) && Number.isFinite(r.dt_max_c)))
      .map((r) => r.turns),
  );
  const nOk = $derived(
    rows.find((r) => within(r.k_buck, app.conv.k_buck_max) && within(r.k_boost, app.conv.k_boost_max))?.turns ?? null,
  );
  const stackLabel = $derived(`${app.stack > 1 ? app.stack + 'x' : ''}${app.coreId}`);

  function kChart(p: Palette, t: boolean) {
    if (!rows.length) return null;
    return lineOption(
      p,
      {
        title: `Ripple ratio K vs turns, ${stackLabel}`,
        xName: 'Turns N',
        yName: 'K = ΔI / IL',
        yMin: 0,
        series: [
          { name: 'Buck K (ΔImax/ILmax)', data: rows.map((r) => [r.turns, r.k_buck]), style: 0 },
          { name: 'Boost K (ΔImax/ILmax)', data: rows.map((r) => [r.turns, r.k_boost]), style: 1 },
          { name: `Boost point K @ ${app.conv.vin_min}→${app.conv.vout_max} V`, data: rows.map((r) => [r.turns, r.k_boost_ref]), style: 2, width: 1.4 },
        ],
        hlines: [
          { value: app.conv.k_buck_max, label: `buck limit ${app.conv.k_buck_max}` },
          { value: app.conv.k_boost_max, label: `boost limit ${app.conv.k_boost_max}` },
        ],
        vlines: [
          { value: app.turns, label: `N = ${app.turns}`, kind: 'mark' },
          ...(nOk !== null && nOk !== app.turns ? [{ value: nOk, label: `min N = ${nOk}`, kind: 'mark' as const }] : []),
        ],
        legend: 'inside',
      },
      t,
    );
  }

  function lChart(p: Palette, t: boolean) {
    if (!rows.length) return null;
    return lineOption(
      p,
      {
        title: `Inductance and peak current vs turns, ${stackLabel}`,
        xName: 'Turns N',
        yName: 'Inductance (µH)',
        y2Name: 'Peak current (A)',
        yMin: 0,
        y2Min: 0,
        series: [
          { name: 'L0', data: rows.map((r) => [r.turns, r.l0_uh]), style: 2 },
          { name: 'Leff at Ipk max', data: rows.map((r) => [r.turns, r.l_at_ipk_max_uh]), style: 0 },
          { name: 'Ipk max', data: rows.map((r) => [r.turns, r.ipk_max]), style: 1, yAxis: 1 },
        ],
        vlines: [{ value: app.turns, label: `N = ${app.turns}`, kind: 'mark' }],
        legend: 'inside',
      },
      t,
    );
  }

  function pChart(p: Palette, t: boolean) {
    if (!rows.length) return null;
    return lineOption(
      p,
      {
        title: `Worst-case loss and temperature rise vs turns, ${stackLabel}`,
        xName: 'Turns N',
        yName: 'Total loss (W)',
        y2Name: 'ΔT (°C)',
        yMin: 0,
        y2Min: 0,
        series: [
          { name: 'P total max', data: rows.map((r) => [r.turns, plotted(r.p_total_max_mw, 1e-3)]), style: 0 },
          { name: 'ΔT max', data: rows.map((r) => [r.turns, plotted(r.dt_max_c)]), style: 1, yAxis: 1 },
        ],
        vlines: [{ value: app.turns, label: `N = ${app.turns}`, kind: 'mark' }],
        legend: 'inside',
      },
      t,
    );
  }

  // Rdc of the winding at its reference temperature: the fixed copper temperature, or 20 °C when
  // the copper follows the rise (the losses use Rdc at the operating temperature).
  const header = $derived([
    'N', 'L0 µH', 'K buck', 'K boost', 'K boost @ref', 'Ipk max A', 'Leff@Ipk µH', 'H max Oe', '%µ min', 'P max mW', 'ΔT max °C', 'passes',
    `Rdc @${app.cuTempAuto ? 20 : app.cuTemp} °C mΩ`,
  ]);
  const csvRows = $derived(
    rows.map((r) => [r.turns, r.l0_uh, r.k_buck, r.k_boost, r.k_boost_ref, r.ipk_max, r.l_at_ipk_max_uh, r.h_max, r.mu_min_pct, r.p_total_max_mw, r.dt_max_c, r.passes, milli(r.rdc_ohm)]),
  );
  const shown = $derived(
    rows.map((r) => [
      r.turns, fx(r.l0_uh, 2),
      { text: fx(r.k_buck, 3), cls: within(r.k_buck, app.conv.k_buck_max) ? 'pass' : 'fail' },
      { text: fx(r.k_boost, 3), cls: within(r.k_boost, app.conv.k_boost_max) ? 'pass' : 'fail' },
      fx(r.k_boost_ref, 3), fx(r.ipk_max, 3), fx(r.l_at_ipk_max_uh, 2), fx(r.h_max, 1), fx(r.mu_min_pct, 1),
      fx(r.p_total_max_mw, 0), fx(r.dt_max_c, 1), r.passes, fx(milli(r.rdc_ohm), 1),
    ]),
  );
</script>

<div class="ctrl">
  <div class="w"><NumField label="N from" bind:value={app.sweepMin} min={1} max={200} step={1} slider={false} /></div>
  <div class="w"><NumField label="N to" bind:value={app.sweepMax} min={1} max={200} step={1} slider={false} /></div>
  <p class="muted">
    Each N is solved over a {18}×{30} Vin–Vout grid at Iout max (power limited) plus the reference points.
    {#if nOk !== null}Smallest N meeting both K limits: <b>{nOk}</b>.{:else}No N in range meets both K limits.{/if}
    {#if q.busy}<span class="busy">computing…</span>{/if}
  </p>
</div>
{#if q.error}<p class="err">{q.error}</p>{/if}

<div class="grid2">
  <Chart title="K vs N" build={kChart} height={400}
    csv={() => ({ header: ['N', 'K_buck', 'K_boost', 'K_boost_ref'], rows: rows.map((r) => [r.turns, r.k_buck, r.k_boost, r.k_boost_ref]) })} />
  <Chart title="L and Ipk vs N" build={lChart} height={400}
    csv={() => ({ header: ['N', 'L0_uH', 'Leff_at_Ipk_uH', 'Ipk_max_A'], rows: rows.map((r) => [r.turns, r.l0_uh, r.l_at_ipk_max_uh, r.ipk_max]) })} />
  <Chart title="Loss and temperature rise vs N" build={pChart} height={360}
    note={unsettled.length ? `No value for N ${runs(unsettled)}: a point of the range has no steady state in the model (infinite loss and rise).` : ''}
    csv={() => ({ header: ['N', 'P_total_max_mW', 'dT_max_C'], rows: rows.map((r) => [r.turns, r.p_total_max_mw, r.dt_max_c]) })} />
  <DataTable title="Turns sweep" {header} rows={shown} {csvRows} compact highlight={rows.findIndex((r) => r.turns === app.turns)} />
</div>

<style>
  .ctrl {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-bottom: 10px;
  }
  .w {
    width: 170px;
  }
  .ctrl p {
    margin: 0;
    font-size: 12.5px;
  }
  .busy {
    margin-left: 8px;
    color: var(--muted);
  }
  .err {
    color: var(--bad);
  }
</style>
