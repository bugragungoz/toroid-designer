<script lang="ts">
  import { app } from '../lib/state.svelte';
  import { call } from '../lib/api';
  import type { FinderRow } from '../lib/types';
  import { tooltipStyle, type Palette, type Option } from '../lib/chart';
  import { fx, plotted, toCsv } from '../lib/format';
  import { esc } from '../lib/draw/svg';
  import { exportFile } from '../lib/export';
  import { notify } from '../lib/notify.svelte';
  import Chart from '../components/Chart.svelte';
  import NumField from '../components/NumField.svelte';

  let rows = $state<FinderRow[]>([]);
  let busy = $state(false);
  let error = $state('');
  let elapsed = $state(0);
  let sortKey = $state<keyof FinderRow>('ve_cm3');
  let sortAsc = $state(true);

  const mats = $derived((app.lib?.materials ?? []).slice().sort((a, b) => parseInt(a.id) - parseInt(b.id)));
  const candidates = $derived((app.lib?.cores ?? []).filter((c) => app.finderMaterials.includes(c.material)));

  function toggle<T>(list: T[], v: T): T[] {
    return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
  }

  async function run() {
    if (!app.design) return;
    busy = true;
    error = '';
    const t0 = performance.now();
    try {
      const spec = {
        stacks: app.finderStacks.length ? app.finderStacks : [1],
        n_max: app.finderNmax,
        max_od_mm: app.finderMaxOd || null,
        max_ht_mm: app.finderMaxHt || null,
      };
      const used = new Set(candidates.map((c) => c.material));
      rows = await call<FinderRow[]>('find_cores', {
        design: $state.snapshot(app.design),
        converter: $state.snapshot(app.conv),
        opts: $state.snapshot(app.opts),
        cores: $state.snapshot(candidates),
        materials: $state.snapshot((app.lib?.materials ?? []).filter((m) => used.has(m.id))),
        spec,
      });
    } catch (e) {
      error = String((e as Error)?.message ?? e);
    }
    elapsed = (performance.now() - t0) / 1000;
    busy = false;
  }

  const view = $derived(
    rows
      .filter((r) => r.feasible && (!app.finderOnlyPass || r.all_pass))
      .slice()
      .sort((a, b) => {
        if (a.all_pass !== b.all_pass) return a.all_pass ? -1 : 1;
        const x = a[sortKey] as number | string;
        const y = b[sortKey] as number | string;
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
        return sortAsc ? c : -c;
      }),
  );
  /** Designs the scatter leaves out: no finite worst-case loss (infinite, sent as null). */
  const unplotted = $derived(view.filter((r) => !Number.isFinite(r.p_total_max_mw)).length);
  const nInfeasible = $derived(rows.filter((r) => !r.feasible).length);
  const nPass = $derived(rows.filter((r) => r.all_pass).length);
  const failNames: Record<string, string> = {
    K: 'ripple ratio K', OCP: 'peak current vs OCP', '%mu': 'minimum %µ', dT: 'temperature rise',
    J: 'current density J', fit: 'winding fit',
  };
  /** Most frequent failing check among feasible rows. */
  const topFail = $derived.by(() => {
    const n: Record<string, number> = {};
    for (const r of rows) if (r.feasible) for (const f of r.fails) n[f] = (n[f] ?? 0) + 1;
    const best = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
    return best ? { name: failNames[best[0]] ?? best[0], count: best[1] } : null;
  });

  const cols: [keyof FinderRow, string, number][] = [
    ['core_id', 'Part', -1],
    ['stack', 'Stack', 0],
    ['turns', 'N', 0],
    ['l0_uh', 'L0 µH', 1],
    ['l_at_ipk_uh', 'Leff@Ipk µH', 1],
    ['k_buck', 'K buck', 3],
    ['k_boost', 'K boost', 3],
    ['ipk_max', 'Ipk A', 2],
    ['mu_min_pct', '%µ min', 1],
    ['p_core_max_mw', 'P core mW', 0],
    ['p_cu_max_mw', 'P Cu mW', 0],
    ['p_total_max_mw', 'P total mW', 0],
    ['dt_max_c', 'ΔT °C', 1],
    ['j_a_mm2', 'J A/mm²', 2],
    ['passes', 'Passes', 0],
    ['ve_cm3', 'Ve cm³', 2],
    ['od_mm', 'OD mm', 1],
    ['ht_mm', 'HT mm', 1],
  ];

  function sortBy(k: keyof FinderRow) {
    if (sortKey === k) sortAsc = !sortAsc;
    else {
      sortKey = k;
      sortAsc = true;
    }
  }

  function use(r: FinderRow) {
    app.setCore(r.core_id);
    app.stack = r.stack;
    app.turns = r.turns;
    app.alOverrideOn = false;
    app.tab = 'point';
  }

  async function exportCsv() {
    const header = [...cols.map((c) => c[1]), 'full winding', 'all checks', 'fails'];
    const data = view.map((r) => [...cols.map(([k]) => r[k] as unknown), r.full_capacity, r.all_pass ? 'PASS' : 'FAIL', r.fails.join(' ')]);
    const path = await exportFile('core finder', 'csv', toCsv(header, data));
    if (path) notify(`Saved ${path}`);
  }

  function scatter(p: Palette, t: boolean): Option | null {
    if (!view.length) return null;
    const pass = view.filter((r) => r.all_pass);
    const fail = view.filter((r) => !r.all_pass);
    // A design without a finite worst-case loss (sent as null) has no place on the log axis.
    const pt = (r: FinderRow) => ({ value: [r.ve_cm3, plotted(r.p_total_max_mw, 1e-3), plotted(r.dt_max_c)], name: `${r.stack > 1 ? r.stack + 'x' : ''}${r.core_id} N=${r.turns}` });
    const ax = { color: p.report ? p.fg : p.muted, fontSize: p.fs };
    return {
      backgroundColor: p.bg,
      animation: false,
      textStyle: { fontFamily: p.font, color: p.fg },
      title: t ? { text: 'Core volume vs worst-case loss', left: 'center', top: 6, textStyle: { color: p.fg, fontSize: p.fs + 2 } } : undefined,
      legend: { top: t ? 36 : 4, textStyle: { color: p.fg, fontSize: p.fs }, data: ['All checks pass', 'Fails a check'] },
      grid: { left: p.report ? 80 : 66, right: 30, top: t ? 76 : 44, bottom: p.report ? 64 : 54 },
      tooltip: p.report ? undefined : { trigger: 'item', ...tooltipStyle(p), formatter: (x: { name: string; value: number[] }) => `${esc(x.name)}<br/>Ve ${fx(x.value[0], 2)} cm³ · P ${fx(x.value[1], 3)} W · ΔT ${fx(x.value[2], 1)} °C` },
      xAxis: { type: 'log', name: 'Core volume Ve (cm³)', nameLocation: 'middle', nameGap: p.report ? 40 : 32, nameTextStyle: { color: p.fg, fontSize: p.fs + 1 }, axisLabel: ax, splitLine: { lineStyle: { color: p.grid } }, axisLine: { lineStyle: { color: p.axis } } },
      yAxis: { type: 'log', name: 'Worst-case total loss (W)', nameLocation: 'middle', nameGap: p.report ? 56 : 48, nameTextStyle: { color: p.fg, fontSize: p.fs + 1 }, axisLabel: ax, splitLine: { lineStyle: { color: p.grid } }, axisLine: { lineStyle: { color: p.axis } } },
      series: [
        { name: 'All checks pass', type: 'scatter', data: pass.map(pt), symbolSize: 8, itemStyle: { color: p.accent } },
        { name: 'Fails a check', type: 'scatter', data: fail.map(pt), symbolSize: 6, itemStyle: { color: 'transparent', borderColor: p.muted, borderWidth: 1.2 } },
      ],
    };
  }
</script>

<div class="box ctrl">
  <div class="grp">
    <span class="lbl">Materials</span>
    <div class="chips">
      {#each mats as m}
        <button class="chipbtn" class:on={app.finderMaterials.includes(m.id)} onclick={() => (app.finderMaterials = toggle(app.finderMaterials, m.id))} title={m.description}>-{m.id}</button>
      {/each}
    </div>
  </div>
  <div class="grp">
    <span class="lbl">Stack</span>
    <div class="chips">
      {#each [1, 2, 3, 4] as k}
        <button class="chipbtn" class:on={app.finderStacks.includes(k)} onclick={() => (app.finderStacks = toggle(app.finderStacks, k).sort())}>{k}×</button>
      {/each}
    </div>
  </div>
  <div class="nums">
    <div class="w"><NumField label="N max" bind:value={app.finderNmax} min={5} max={500} step={1} slider={false} /></div>
    <div class="w"><NumField label="OD max" unit="mm" bind:value={app.finderMaxOd} min={0} max={200} step={1} slider={false} hint="0 = no limit" /></div>
    <div class="w"><NumField label="Height max" unit="mm" bind:value={app.finderMaxHt} min={0} max={200} step={1} slider={false} hint="0 = no limit" /></div>
  </div>
  <div class="run">
    <button class="primary" onclick={run} disabled={busy || !candidates.length}>{busy ? 'Searching…' : `Find cores (${candidates.length * app.finderStacks.length} candidates)`}</button>
    <label class="chk"><input type="checkbox" bind:checked={app.finderOnlyPass} /> Only designs that pass every check</label>
  </div>
  <p class="muted small">
    For each part and stack the smallest N meeting both K limits is found, then losses, ΔT, current density and the
    full-winding fit are checked at that N. Wire, AL tolerance, %µ multiplier and the converter come from the sidebar.
  </p>
</div>
{#if error}<p class="err">Error: {error}</p>{/if}

{#if rows.length}
  <p class="summary">
    <span class="chip accent">{nPass} pass</span>
    <span class="chip">{rows.length - nPass - nInfeasible} fail a check</span>
    <span class="chip">{nInfeasible} cannot meet K up to N = {app.finderNmax}</span>
    {#if topFail && nPass === 0}
      <span class="hint">Most designs fail on {topFail.name} ({topFail.count}). Check the acceptance limits in the sidebar.</span>
    {/if}
    <span class="muted small">{fx(elapsed, 1)} s</span>
    <button class="ghost" onclick={exportCsv}>CSV</button>
  </p>
  <div class="grid2">
    <div class="box tblbox">
      <div class="scroll">
        <table>
          <thead>
            <tr>
              {#each cols as [k, label]}
                <th class:sorted={sortKey === k}><button class="th" onclick={() => sortBy(k)}>{label}{sortKey === k ? (sortAsc ? ' ↑' : ' ↓') : ''}</button></th>
              {/each}
              <th>Result</th><th></th>
            </tr>
          </thead>
          <tbody>
            {#each view.slice(0, 300) as r}
              <tr class:pass={r.all_pass}>
                {#each cols as [k, , d]}
                  <td class:first={d < 0}>{d < 0 ? r[k] : fx(r[k] as number, d)}</td>
                {/each}
                <td class={r.all_pass ? 'ok' : 'bad'}>{r.all_pass ? 'PASS' : r.fails.join(', ')}</td>
                <td><button class="ghost" onclick={() => use(r)}>Use</button></td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if view.length > 300}<p class="muted small">Showing 300 of {view.length}; export CSV for all.</p>{/if}
    </div>
    <Chart title="Volume vs loss" build={scatter} height={480}
      note={unplotted ? `${unplotted} of ${view.length} designs are not plotted: their worst-case loss has no finite value.` : ''}
      csv={() => ({ header: ['part', 'stack', 'N', 'Ve_cm3', 'P_total_mW', 'dT_C', 'pass'], rows: view.map((r) => [r.core_id, r.stack, r.turns, r.ve_cm3, r.p_total_max_mw, r.dt_max_c, r.all_pass]) })} />
  </div>
{:else if !busy}
  <p class="muted">Pick materials and stack counts, then run the search.</p>
{/if}

<style>
  .ctrl {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-bottom: 12px;
  }
  .grp {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .lbl {
    width: 70px;
    font-size: 12.5px;
    color: var(--fg-2);
  }
  .chips {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .chipbtn {
    padding: 3px 12px;
    font: 500 12px var(--mono);
    background: transparent;
    color: var(--muted);
  }
  .chipbtn.on {
    background: var(--accent-quiet);
    color: var(--accent-ink);
    border-color: transparent;
  }
  .nums {
    display: flex;
    gap: 18px;
    flex-wrap: wrap;
  }
  .w {
    width: 190px;
  }
  .run {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    color: var(--fg-2);
  }
  .small {
    font-size: 11.5px;
    margin: 0;
  }
  .summary {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 10px;
  }
  .tblbox {
    padding: 8px 10px;
    min-width: 0;
  }
  .scroll {
    overflow: auto;
    max-height: 560px;
  }
  table {
    border-collapse: collapse;
    width: 100%;
    font: 12px var(--mono);
  }
  th {
    position: sticky;
    top: 0;
    background: var(--panel);
    border-bottom: 1px solid var(--line);
    padding: 0;
    white-space: nowrap;
  }
  .th {
    background: transparent;
    border: 0;
    border-radius: 0;
    color: var(--muted);
    font: 500 11.5px var(--sans);
    padding: 6px 7px;
    width: 100%;
    text-align: right;
  }
  th.sorted .th {
    color: var(--accent-ink);
  }
  td {
    text-align: right;
    padding: 4px 7px;
    border-bottom: 1px solid var(--line-2);
    white-space: nowrap;
  }
  td.first {
    text-align: left;
    font-family: var(--sans);
  }
  td.ok {
    color: var(--ok);
  }
  td.bad {
    color: var(--bad);
  }
  tr.pass td.first {
    color: var(--accent-ink);
  }
  .err {
    color: var(--bad);
  }
  .hint {
    font-size: 12px;
    color: var(--warn, var(--muted));
  }
</style>
