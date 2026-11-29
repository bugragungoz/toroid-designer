<script lang="ts">
  import { app, useCall, type Variant } from '../lib/state.svelte';
  import type { LiResult, LossSummary, SweepRow, Design } from '../lib/types';
  import { call } from '../lib/api';
  import { lineOption, tooltipStyle, type Palette, type Option } from '../lib/chart';
  import { fx } from '../lib/format';
  import Chart from '../components/Chart.svelte';
  import DataTable from '../components/DataTable.svelte';
  import CorePicker from '../components/CorePicker.svelte';
  import NumField from '../components/NumField.svelte';

  const shown = $derived(app.configs.filter((c) => c.show));
  const designs = $derived(shown.map((c) => app.configDesign(c)).filter((d): d is Design => !!d));

  const li = useCall<LiResult>(() =>
    designs.length ? { cmd: 'li_curves', args: { designs, i_max: app.liImax, n: 361 } } : null,
  );

  // Per-variant loss summary and K-vs-N sweep.
  let sums = $state<(LossSummary | null)[]>([]);
  let sweeps = $state<(SweepRow[] | null)[]>([]);
  let busy = $state(false);
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const ds = $state.snapshot(designs) as Design[];
    const conv = $state.snapshot(app.conv);
    const opts = $state.snapshot(app.opts);
    const op = $state.snapshot(app.op);
    const doSweep = app.compareSweep;
    const nMin = Math.min(app.sweepMin, app.sweepMax);
    const nMax = Math.max(app.sweepMin, app.sweepMax);
    const my = ++seq;
    busy = true;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const s = await Promise.all(ds.map((d) => call<LossSummary>('losses', { design: d, converter: conv, opts, op }).catch(() => null)));
      if (my !== seq) return;
      sums = s;
      if (doSweep) {
        const w = await Promise.all(
          ds.map((d) => call<SweepRow[]>('sweep_turns', { design: d, converter: conv, opts, n_min: nMin, n_max: nMax, grid: { n_vin: 12, n_vout: 20 } }).catch(() => null)),
        );
        if (my !== seq) return;
        sweeps = w;
      }
      busy = false;
    }, 80);
  });

  const res = $derived(li.data);
  const names = $derived(shown.map((c) => c.name));

  function ipkLines() {
    const pk = sums
      .filter((s): s is LossSummary => !!s)
      .map((s) => Math.max(s.envelope.boost?.ipk_max.value ?? 0, s.envelope.buck?.ipk_max.value ?? 0));
    const v: { value: number; label: string; kind?: 'limit' | 'mark' }[] = [];
    if (pk.length) {
      const lo = Math.min(...pk);
      const hi = Math.max(...pk);
      if (hi - lo > 0.3) {
        v.push({ value: lo, label: `Ipk min ${fx(lo, 2)} A`, kind: 'mark' });
        v.push({ value: hi, label: `Ipk max ${fx(hi, 2)} A`, kind: 'mark' });
      } else v.push({ value: hi, label: `Ipk ${fx(hi, 2)} A`, kind: 'mark' });
    }
    v.push({ value: app.conv.ocp_a, label: `OCP ${app.conv.ocp_a} A` });
    return v;
  }

  function lChart(p: Palette, t: boolean) {
    if (!res) return null;
    return lineOption(p, {
      title: 'Inductance vs current',
      xName: 'Inductor current I (A)', yName: 'Effective inductance Leff (µH)',
      xMin: 0, xMax: app.liImax, yMin: 0,
      series: res.curves.map((c, i) => ({ name: c.name, data: c.i.map((x, k) => [x, c.l_uh[k]] as [number, number]), style: i })),
      vlines: ipkLines(),
      points: res.curves.length <= 3 ? res.crossings.map((x) => ({ x: x.i, y: x.l_uh, label: `${fx(x.i, 2)} A` })) : [],
      legend: 'auto',
    }, t);
  }
  function muChart(p: Palette, t: boolean) {
    if (!res) return null;
    return lineOption(p, {
      title: 'Permeability vs current',
      xName: 'Inductor current I (A)', yName: 'Initial permeability (%)',
      xMin: 0, xMax: app.liImax, yMin: 0, yMax: 100,
      series: res.curves.map((c, i) => ({ name: c.name, data: c.i.map((x, k) => [x, c.mu_pct[k]] as [number, number]), style: i })),
      vlines: ipkLines(),
      legend: 'auto',
    }, t);
  }
  function kChart(p: Palette, t: boolean) {
    if (!sweeps.some((s) => s)) return null;
    const series = sweeps.flatMap((rows, i) =>
      rows
        ? [
            ...(app.conv.topology !== 'boost' ? [{ name: `${names[i]} · buck`, data: rows.map((r) => [r.turns, r.k_buck] as [number, number]), style: 2, color: p.series[i % p.series.length], width: 1.6 }] : []),
            ...(app.conv.topology !== 'buck' ? [{ name: `${names[i]} · boost`, data: rows.map((r) => [r.turns, r.k_boost] as [number, number]), style: 0, color: p.series[i % p.series.length], width: 2 }] : []),
          ]
        : [],
    );
    return lineOption(p, {
      title: 'Ripple ratio K vs turns',
      xName: 'Turns N', yName: 'K = ΔImax / ILmax', yMin: 0, yMax: +(3 * Math.max(app.conv.k_buck_max, app.conv.k_boost_max)).toFixed(2),
      series,
      hlines: [
        ...(app.conv.topology !== 'boost' ? [{ value: app.conv.k_buck_max, label: `buck limit ${app.conv.k_buck_max}` }] : []),
        ...(app.conv.topology !== 'buck' ? [{ value: app.conv.k_boost_max, label: `boost limit ${app.conv.k_boost_max}` }] : []),
      ],
      legend: 'auto',
    }, t);
  }
  function lossChart(p: Palette, t: boolean): Option | null {
    if (!sums.some((s) => s)) return null;
    const core = sums.map((s) => (s ? Math.max(s.envelope.boost?.p_core_max.value ?? 0, s.envelope.buck?.p_core_max.value ?? 0) : 0));
    const cu = sums.map((s) => (s ? Math.max(s.envelope.boost?.p_cu_max.value ?? 0, s.envelope.buck?.p_cu_max.value ?? 0) : 0));
    const dt = sums.map((s) => (s ? Math.max(s.envelope.boost?.dt_max.value ?? 0, s.envelope.buck?.dt_max.value ?? 0) : 0));
    const ax = { color: p.report ? p.fg : p.muted, fontSize: p.fs };
    return {
      backgroundColor: p.bg,
      animation: false,
      textStyle: { fontFamily: p.font, color: p.fg },
      title: t ? { text: 'Worst-case losses', left: 'center', top: 6, textStyle: { color: p.fg, fontSize: p.fs + 2 } } : undefined,
      legend: { top: t ? 36 : 4, textStyle: { color: p.fg, fontSize: p.fs }, data: ['Core loss', 'Copper loss (DC)', 'ΔT'] },
      grid: { left: p.report ? 80 : 66, right: p.report ? 80 : 66, top: t ? 76 : 44, bottom: names.length > 3 ? 110 : p.report ? 70 : 60 },
      tooltip: p.report ? undefined : { trigger: 'axis', ...tooltipStyle(p) },
      xAxis: { type: 'category', data: names, axisLabel: { ...ax, color: p.fg, interval: 0, rotate: names.length > 3 ? 28 : 0, width: 160, overflow: 'truncate' }, axisLine: { lineStyle: { color: p.axis } } },
      yAxis: [
        { type: 'value', name: 'Loss (mW)', nameLocation: 'middle', nameGap: p.report ? 56 : 48, nameTextStyle: { color: p.fg, fontSize: p.fs + 1 }, axisLabel: ax, splitLine: { lineStyle: { color: p.grid } }, axisLine: { show: true, lineStyle: { color: p.axis } } },
        { type: 'value', name: 'ΔT (°C)', nameLocation: 'middle', nameGap: p.report ? 48 : 40, nameTextStyle: { color: p.fg, fontSize: p.fs + 1 }, axisLabel: ax, splitLine: { show: false }, axisLine: { show: true, lineStyle: { color: p.axis } } },
      ],
      series: [
        { name: 'Core loss', type: 'bar', stack: 'p', data: core.map((v) => +v.toFixed(1)), itemStyle: { color: p.series[0] }, barMaxWidth: 56 },
        { name: 'Copper loss (DC)', type: 'bar', stack: 'p', data: cu.map((v) => +v.toFixed(1)), itemStyle: { color: p.series[4] } },
        {
          name: 'ΔT', type: 'line', yAxisIndex: 1, data: dt.map((v) => +v.toFixed(2)), symbol: 'rect', symbolSize: 9,
          lineStyle: { color: p.accent, type: 'dashed', width: 1.5 }, itemStyle: { color: p.accent },
          markLine: { symbol: 'none', silent: true, data: [{ yAxis: app.conv.dt_max_c, label: { formatter: `ΔT limit ${app.conv.dt_max_c} °C`, color: p.limit, position: 'insideEndTop' }, lineStyle: { color: p.limit, type: 'dashed' } }] },
        },
      ],
    };
  }

  // Metrics table: one column per variant.
  type Metric = [string, (s: LossSummary, d: Design) => number, number, 'min' | 'max' | null];
  const metrics: Metric[] = [
    ['L0 (µH)', (s) => s.custom.l0_uh, 2, null],
    ['AL used (nH/N²)', (s) => s.custom.al_nh, 1, null],
    ['K buck, mode', (s) => s.envelope.buck?.k_mode ?? NaN, 3, 'min'],
    ['K boost, mode', (s) => s.envelope.boost?.k_mode ?? NaN, 3, 'min'],
    ['Ipk max (A)', (s) => Math.max(s.envelope.boost?.ipk_max.value ?? 0, s.envelope.buck?.ipk_max.value ?? 0), 3, 'min'],
    ['Leff at boost max I (µH)', (s) => s.boost_current.l_uh, 2, 'max'],
    ['%µ min', (s) => Math.min(s.envelope.boost?.mu_min.value ?? 999, s.envelope.buck?.mu_min.value ?? 999), 1, 'max'],
    ['Bpk max (G)', (s) => Math.max(s.buck_ripple.bpk_g, s.boost_current.bpk_g, s.boost_ripple.bpk_g), 0, 'min'],
    ['P core max (mW)', (s) => Math.max(s.envelope.boost?.p_core_max.value ?? 0, s.envelope.buck?.p_core_max.value ?? 0), 0, 'min'],
    ['P copper max (mW)', (s) => Math.max(s.envelope.boost?.p_cu_max.value ?? 0, s.envelope.buck?.p_cu_max.value ?? 0), 0, 'min'],
    ['P total max (mW)', (s) => Math.max(s.envelope.boost?.p_total_max.value ?? 0, s.envelope.buck?.p_total_max.value ?? 0), 0, 'min'],
    ['ΔT max (°C)', (s) => Math.max(s.envelope.boost?.dt_max.value ?? 0, s.envelope.buck?.dt_max.value ?? 0), 1, 'min'],
    ['Rdc (mΩ)', (s) => s.winding.rdc_ohm * 1e3, 2, 'min'],
    ['Passes / full winding', (s) => s.winding.passes / (s.winding.table_full_winding ?? s.winding.inner_capacity), 2, null],
    ['Core volume (cm³)', (_s, d) => d.core.ve_cm3 * d.stack, 2, 'min'],
  ];
  const tableRows = $derived(
    metrics.map(([name, f, dg, best]) => {
      const vals = sums.map((s, i) => (s && designs[i] ? f(s, designs[i]) : NaN));
      const fin = vals.filter((v) => Number.isFinite(v));
      const target = best === 'min' ? Math.min(...fin) : best === 'max' ? Math.max(...fin) : NaN;
      return [name, ...vals.map((v) => ({ text: fx(v, dg), cls: best && fin.length > 1 && v === target ? 'best' : '' }))];
    }),
  );
  const passRow = $derived([
    'All checks',
    ...sums.map((s) => (s ? { text: s.checks.every((c) => c.pass) ? 'PASS' : 'FAIL ' + s.checks.filter((c) => !c.pass).map((c) => c.id).join(', '), cls: s.checks.every((c) => c.pass) ? 'pass' : 'fail' } : '-')),
  ]);

  // Presets
  let nextId = $derived(Math.max(0, ...app.configs.map((c) => c.id)) + 1);
  function base(name: string, over: Partial<Variant> = {}): Variant {
    return {
      id: 0, name, coreId: app.coreId, stack: app.stack, turns: app.turns,
      alOverride: app.alOverrideOn ? app.alOverride : null, wireD: null, strands: null, show: true, ...over,
    };
  }
  function setList(list: Variant[]) {
    let id = 1;
    app.configs = list.map((v) => ({ ...v, id: id++ }));
  }
  function add(v: Variant) {
    app.configs = [...app.configs, { ...v, id: nextId }];
  }
  function presetMaterials() {
    const core = app.core;
    if (!core) return;
    const parts = (app.lib?.cores ?? []).filter((c) => c.shape === core.shape).sort((a, b) => parseInt(a.material) - parseInt(b.material));
    setList(parts.slice(0, 8).map((c) => base(`${app.stack > 1 ? app.stack + 'x' : ''}${c.id} N=${app.turns}`, { coreId: c.id, alOverride: null })));
  }
  function presetTurns() {
    const n = app.turns;
    const steps = [-8, -4, 0, 4, 8].map((d) => Math.max(1, n + d));
    setList([...new Set(steps)].map((t) => base(`N=${t}`, { turns: t })));
  }
  function presetStack() {
    setList([1, 2, 3].map((k) => base(`${k > 1 ? k + 'x' : ''}${app.coreId} N=${app.turns}`, { stack: k, alOverride: null })));
  }
  function presetReport() {
    setList([
      base('Single T90-26 (N=44)', { coreId: 'T90-26', stack: 1, turns: 44, alOverride: null }),
      base('Stacked 2xT90-26 (N=26)', { coreId: 'T90-26', stack: 2, turns: 26, alOverride: null }),
      base('Stacked, measured AL 126 (N=26)', { coreId: 'T90-26', stack: 2, turns: 26, alOverride: 126 }),
    ]);
  }
  function useAsDesign(v: Variant) {
    app.setCore(v.coreId);
    app.stack = v.stack;
    app.turns = v.turns;
    app.alOverrideOn = v.alOverride !== null;
    if (v.alOverride !== null) app.alOverride = v.alOverride;
    if (v.wireD !== null) app.wire.diameter_mm = v.wireD;
    if (v.strands !== null) app.wire.strands = v.strands;
    app.tab = 'point';
  }
</script>

<div class="box cfg">
  <div class="bar">
    <div class="btns">
      <span class="muted small">Quick comparisons</span>
      <button onclick={presetMaterials} title="Same shape, every available material, same turns">Materials on this core</button>
      <button onclick={presetTurns} title="Current design with N-8 ... N+8">Turn count</button>
      <button onclick={presetStack} title="1, 2 and 3 stacked cores with the same turns">Stack count</button>
      <button onclick={presetReport}>Report designs</button>
    </div>
    <button class="primary" onclick={() => add(base(`${app.stack > 1 ? app.stack + 'x' : ''}${app.coreId} N=${app.turns}`))}>Add current design</button>
  </div>
  <div class="scroll">
    <table>
      <thead>
        <tr><th></th><th>Name</th><th>Core</th><th>Stack</th><th>Turns</th><th>AL override</th><th>Wire mm</th><th>Strands</th><th></th></tr>
      </thead>
      <tbody>
        {#each app.configs as c (c.id)}
          <tr>
            <td><input type="checkbox" bind:checked={c.show} aria-label="Show {c.name}" /></td>
            <td><input class="name" bind:value={c.name} /></td>
            <td><CorePicker compact value={c.coreId} onchange={(id) => (c.coreId = id)} /></td>
            <td><input class="num" type="number" min="1" max="6" bind:value={c.stack} /></td>
            <td><input class="num" type="number" min="1" max="300" bind:value={c.turns} /></td>
            <td>
              <input class="num" type="number" placeholder="auto" value={c.alOverride ?? ''}
                onchange={(e) => { const v = parseFloat((e.currentTarget as HTMLInputElement).value); c.alOverride = Number.isFinite(v) && v > 0 ? v : null; }} />
            </td>
            <td>
              <input class="num" type="number" step="0.01" placeholder={String(app.wire.diameter_mm)} value={c.wireD ?? ''}
                onchange={(e) => { const v = parseFloat((e.currentTarget as HTMLInputElement).value); c.wireD = Number.isFinite(v) && v > 0 ? v : null; }} />
            </td>
            <td>
              <input class="num" type="number" placeholder={String(app.wire.strands)} value={c.strands ?? ''}
                onchange={(e) => { const v = parseInt((e.currentTarget as HTMLInputElement).value); c.strands = Number.isFinite(v) && v > 0 ? v : null; }} />
            </td>
            <td class="acts">
              <button class="ghost" onclick={() => useAsDesign(c)}>Use</button>
              <button class="ghost" onclick={() => (app.configs = app.configs.filter((x) => x.id !== c.id))}>Remove</button>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <div class="row">
    <div class="w"><NumField label="I max" unit="A" bind:value={app.liImax} min={1} max={60} step={0.5} slider={false} /></div>
    <label class="chk"><input type="checkbox" bind:checked={app.compareSweep} /> K-vs-N sweep (N {app.sweepMin}–{app.sweepMax})</label>
    <span class="muted small">Empty fields follow the sidebar. Material, fit, wire build and converter are shared.{#if busy} Computing…{/if}</span>
  </div>
  {#if res?.crossings.length}
    <p class="muted small cross">
      L–I crossings:
      {#each res.crossings.slice(0, 8) as x}<span>{res.curves[x.a].name} × {res.curves[x.b].name}: <b>{fx(x.i, 3)} A</b> at {fx(x.l_uh, 2)} µH</span>{/each}
    </p>
  {/if}
</div>

<div class="grid2">
  <Chart title="Inductance vs current" build={lChart} height={400}
    csv={() => res ? { header: ['I_A', ...res.curves.map((c) => `${c.name} L_uH`)], rows: res.curves[0].i.map((x, k) => [x, ...res.curves.map((c) => c.l_uh[k])]) } : null} />
  <Chart title="Permeability vs current" build={muChart} height={400}
    csv={() => res ? { header: ['I_A', ...res.curves.map((c) => `${c.name} %mu`)], rows: res.curves[0].i.map((x, k) => [x, ...res.curves.map((c) => c.mu_pct[k])]) } : null} />
  {#if app.compareSweep}
    <Chart title="K vs turns" build={kChart} height={400}
      csv={() => ({ header: ['variant', 'N', 'K_buck', 'K_boost'], rows: sweeps.flatMap((r, i) => (r ?? []).map((x) => [names[i], x.turns, x.k_buck, x.k_boost])) })} />
  {/if}
  <Chart title="Worst-case losses" build={lossChart} height={400}
    csv={() => ({ header: ['variant', 'P_core_mW', 'P_cu_mW', 'dT_C'], rows: sums.map((s, i) => [names[i], s?.envelope.boost?.p_core_max.value ?? s?.envelope.buck?.p_core_max.value, s?.envelope.boost?.p_cu_max.value ?? s?.envelope.buck?.p_cu_max.value, s?.envelope.boost?.dt_max.value ?? s?.envelope.buck?.dt_max.value]) })} />
</div>
<div class="mt">
  <DataTable title="Side-by-side metrics (best value marked)" header={['Metric', ...names]} rows={[...tableRows, passRow]} />
</div>

<style>
  .cfg {
    margin-bottom: 14px;
  }
  .bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 10px;
  }
  .btns {
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: wrap;
  }
  .small {
    font-size: 11.5px;
  }
  .scroll {
    overflow-x: auto;
  }
  table {
    border-collapse: collapse;
    width: 100%;
    font-size: 12.5px;
  }
  th {
    text-align: left;
    font-weight: 500;
    font-size: 11.5px;
    color: var(--muted);
    padding: 4px 6px;
    border-bottom: 1px solid var(--line);
    white-space: nowrap;
  }
  td {
    padding: 4px 6px;
    border-bottom: 1px solid var(--line-2);
  }
  .name {
    width: 210px;
  }
  .num {
    width: 76px;
  }
  .acts {
    white-space: nowrap;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-top: 8px;
    flex-wrap: wrap;
  }
  .w {
    width: 170px;
  }
  .chk {
    display: flex;
    gap: 6px;
    align-items: center;
    font-size: 12.5px;
    color: var(--fg-2);
  }
  .cross {
    margin: 8px 0 0;
  }
  .cross span {
    margin-left: 10px;
  }
  .mt {
    margin-top: 14px;
  }
</style>
