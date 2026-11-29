<script lang="ts">
  import NumField from './NumField.svelte';
  import CorePicker from './CorePicker.svelte';
  import { app, defaultConverter } from '../lib/state.svelte';
  import type { Topology } from '../lib/types';

  const c = $derived(app.conv);
  let fswKhz = $state(app.conv.fsw_hz / 1000);
  $effect(() => {
    app.conv.fsw_hz = fswKhz * 1000;
  });

  const topologies: [Topology, string][] = [
    ['fsbb', 'Buck-boost (FSBB)'],
    ['buck', 'Buck'],
    ['boost', 'Boost'],
  ];

  let open = $state<Record<string, boolean>>({ core: true, winding: true, conv: true, op: false, limits: false, solver: false });
</script>

{#snippet head(id: string, title: string, summary: string)}
  <button class="head" onclick={() => (open[id] = !open[id])} aria-expanded={open[id]}>
    <svg class="chev" class:open={open[id]} viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
    <span class="t">{title}</span>
    {#if !open[id]}<span class="sum">{summary}</span>{/if}
  </button>
{/snippet}

<aside>
  <section>
    {@render head('core', 'Core', `${app.stack > 1 ? app.stack + '× ' : ''}${app.coreId}`)}
    {#if open.core}
      <div class="gbody">
        <CorePicker value={app.coreId} onchange={(id) => app.setCore(id)} />
        {#if app.material?.description}<p class="hint">{app.material.description}</p>{/if}
        <NumField label="Stacked cores" bind:value={app.stack} min={1} max={6} step={1} />
        <label class="chk">
          <input type="checkbox" bind:checked={app.alOverrideOn} />
          <span>Use measured AL for the stack</span>
        </label>
        <NumField label="AL (stack)" unit="nH/N²" bind:value={app.alOverride} min={1} max={600} step={1} disabled={!app.alOverrideOn} />
        <NumField label="AL tolerance" unit="%" bind:value={app.alTolPct} min={-20} max={20} step={1} hint="Applied on top of nominal or measured AL. Catalog: ±10 % (-2 material ±5 %)." />
        <label class="sel">
          <span>DC bias fit</span>
          <select bind:value={app.biasFit}>
            {#each app.material?.dc_bias ?? [] as f}<option value={f.id}>{f.id}</option>{/each}
          </select>
        </label>
        <NumField label="%µ multiplier" bind:value={app.muFactor} min={0.7} max={1.2} step={0.005} digits={3} hint="Scales the DC-bias curve. Catalog curve tolerance is +20 % / -10 %." />
      </div>
    {/if}
  </section>

  <section>
    {@render head('winding', 'Winding', `N ${app.turns} · ${app.wire.strands}× ${app.wire.diameter_mm} mm`)}
    {#if open.winding}
      <div class="gbody">
        <NumField label="Turns" bind:value={app.turns} min={1} max={200} step={1} />
        <NumField label="Wire diameter (bare)" unit="mm" bind:value={app.wire.diameter_mm} min={0.1} max={3} step={0.01} />
        <NumField label="Strands in parallel" bind:value={app.wire.strands} min={1} max={20} step={1} />
        <NumField label="Insulation build" unit="mm" bind:value={app.wire.build_mm} min={0} max={0.3} step={0.005} digits={3} hint="Added to the bare diameter (overall = bare + build)." slider={false} />
        <NumField label="Copper temperature" unit="°C" bind:value={app.cuTemp} min={20} max={150} step={1} slider={false} />
      </div>
    {/if}
  </section>

  <section>
    {@render head('conv', 'Converter', `${topologies.find((t) => t[0] === c.topology)?.[1]} · ${c.vin_min}–${c.vin_max} V → ${c.vout_min}–${c.vout_max} V`)}
    {#if open.conv}
      <div class="gbody">
        <div class="seg" role="radiogroup" aria-label="Topology">
          {#each topologies as [id, label]}
            <button role="radio" aria-checked={c.topology === id} class:on={c.topology === id} onclick={() => (app.conv.topology = id)}>{label}</button>
          {/each}
        </div>
        <NumField label="Vin min" unit="V" bind:value={app.conv.vin_min} min={0.5} max={100} step={0.1} slider={false} />
        <NumField label="Vin max" unit="V" bind:value={app.conv.vin_max} min={0.5} max={100} step={0.1} slider={false} />
        <NumField label="Vout min" unit="V" bind:value={app.conv.vout_min} min={0.5} max={100} step={0.1} slider={false} />
        <NumField label="Vout max" unit="V" bind:value={app.conv.vout_max} min={0.5} max={100} step={0.1} slider={false} />
        <NumField label="Iout max" unit="A" bind:value={app.conv.iout_max} min={0.1} max={30} step={0.05} />
        <NumField label="Pmax" unit="W" bind:value={app.conv.p_max} min={1} max={1000} step={1} />
        <NumField label="fsw" unit="kHz" bind:value={fswKhz} min={10} max={500} step={1} />
        {#if c.topology !== 'buck'}<NumField label="Boost efficiency η" bind:value={app.conv.eta_boost} min={0.5} max={1} step={0.01} slider={false} />{/if}
        <NumField label="OCP" unit="A" bind:value={app.conv.ocp_a} min={0.5} max={60} step={0.1} slider={false} />
        {#if c.topology !== 'boost'}<NumField label="K limit, buck" bind:value={app.conv.k_buck_max} min={0.05} max={1.5} step={0.01} slider={false} />{/if}
        {#if c.topology !== 'buck'}<NumField label="K limit, boost" bind:value={app.conv.k_boost_max} min={0.05} max={1.5} step={0.01} slider={false} />{/if}
        <button class="ghost wide" onclick={() => { app.conv = defaultConverter(); fswKhz = 50; }}>Reset to report defaults</button>
      </div>
    {/if}
  </section>

  <section>
    {@render head('op', 'Custom point', `${app.op.vin} V → ${app.op.vout} V, ${app.op.iout} A`)}
    {#if open.op}
      <div class="gbody">
        <NumField label="Vin" unit="V" bind:value={app.op.vin} min={c.vin_min} max={c.vin_max} step={0.1} />
        <NumField label="Vout" unit="V" bind:value={app.op.vout} min={c.vout_min} max={c.vout_max} step={0.1} />
        <NumField label="Iout" unit="A" bind:value={app.op.iout} min={0} max={c.iout_max} step={0.05} />
      </div>
    {/if}
  </section>

  <section>
    {@render head('limits', 'Acceptance limits', `ΔT ${c.dt_max_c} °C · J ${c.j_max_a_mm2} A/mm² · %µ ${c.mu_min_pct}`)}
    {#if open.limits}
      <div class="gbody">
        <NumField label="ΔT max" unit="°C" bind:value={app.conv.dt_max_c} min={5} max={100} step={1} slider={false} />
        <NumField label="Current density max" unit="A/mm²" bind:value={app.conv.j_max_a_mm2} min={1} max={20} step={0.5} slider={false} />
        <NumField label="%µ min at Ipk" unit="%" bind:value={app.conv.mu_min_pct} min={5} max={95} step={1} slider={false} />
      </div>
    {/if}
  </section>

  <section>
    {@render head('solver', 'Solver', app.iterate ? 'Converged' : 'First step')}
    {#if open.solver}
      <div class="gbody">
        <div class="seg">
          <button class:on={app.iterate} onclick={() => (app.iterate = true)}>Converged</button>
          <button class:on={!app.iterate} onclick={() => (app.iterate = false)}>First step (report)</button>
        </div>
        <label class="sel">
          <span>Seed Ipk</span>
          <select bind:value={app.seed}>
            <option value="target_k">IL·(1 + K_target/2)</option>
            <option value="l0">IL + ΔI(L0)/2</option>
          </select>
        </label>
      </div>
    {/if}
  </section>
</aside>

<style>
  aside {
    overflow-y: auto;
    padding: 6px 12px 28px;
    border-right: 1px solid var(--line);
    background: var(--side);
  }
  section {
    border-bottom: 1px solid var(--line);
    padding: 4px 0;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    background: transparent;
    border: 0;
    padding: 9px 6px;
    border-radius: var(--r-row);
    color: var(--fg);
    text-align: left;
  }
  .head:hover {
    background: var(--hover);
  }
  .chev {
    color: var(--muted);
    transition: transform 150ms ease-out;
    flex: 0 0 auto;
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .t {
    font-weight: 600;
    font-size: 13px;
  }
  .sum {
    margin-left: auto;
    color: var(--muted);
    font: 11.5px var(--mono);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .gbody {
    padding: 2px 6px 10px;
  }
  .hint {
    margin: 6px 0 2px;
    font-size: 11.5px;
    color: var(--muted);
    line-height: 1.45;
  }
  .sel {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 5px 0;
    font-size: 12.5px;
    color: var(--fg-2);
  }
  .sel select {
    max-width: 180px;
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12.5px;
    color: var(--fg-2);
    padding: 6px 0 2px;
  }
  .seg {
    display: flex;
    background: var(--input);
    border-radius: var(--r-btn);
    padding: 3px;
    gap: 2px;
    margin: 4px 0 8px;
  }
  .seg button {
    flex: 1;
    border: 0;
    background: transparent;
    color: var(--muted);
    padding: 5px 6px;
    font-size: 11.5px;
    white-space: nowrap;
  }
  .seg button.on {
    background: var(--panel);
    color: var(--fg);
    box-shadow: 0 0 0 1px var(--line-strong);
  }
  .wide {
    width: 100%;
    margin-top: 10px;
  }
</style>
