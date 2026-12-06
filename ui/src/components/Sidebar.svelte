<script lang="ts">
  import NumField from './NumField.svelte';
  import CorePicker from './CorePicker.svelte';
  import CoreSearch from './CoreSearch.svelte';
  import { app, defaultConverter } from '../lib/state.svelte';
  import { live } from '../lib/live.svelte';
  import { paletteFor } from '../lib/chart';
  import { drawCore } from '../lib/draw/core';
  import { PRESET_GROUPS, matchPreset, nearestAwg, presetById, wireMm } from '../lib/wire';
  import type { Topology } from '../lib/types';
  import { notify } from '../lib/notify.svelte';

  /** Selects another core part. A measured AL belongs to the part it was measured on, so a
   *  different part turns it off (as in the library and the core finder). */
  function pickCore(id: string) {
    const before = app.coreId;
    if (id === before) return;
    const alOn = app.alOverrideOn;
    app.setCore(id);
    if (alOn && app.coreId !== before) {
      app.alOverrideOn = false;
      notify(`Measured AL of ${before} turned off for ${app.coreId}.`);
    }
  }

  const c = $derived(app.conv);

  const topologies: [Topology, string][] = [
    ['fsbb', 'Buck-boost (FSBB)'],
    ['buck', 'Buck'],
    ['boost', 'Boost'],
  ];

  let open = $state<Record<string, boolean>>({ core: true, winding: true, conv: true, op: false, limits: false, solver: false });

  // Compact core preview of the working design (top view and one line of winding facts).
  let pvW = $state(0);
  /** Drawing width: the sidebar column, at most 260 px (about 285 px tall). */
  const previewW = $derived(Math.max(160, Math.min(260, Math.floor(pvW) - 10)));
  const preview = $derived.by(() => {
    const L = live.layout;
    const core = app.core;
    const material = app.material;
    if (!L || !core || !material || pvW <= 0) return null;
    return drawCore({ core, material, layout: L, stack: app.stack }, paletteFor(app.theme), { variant: 'compact', width: previewW });
  });
  /** The layout on hand was computed for other inputs: a new one is on its way, or the engine
   *  rejected the current inputs (the hints below say which). The preview is dimmed meanwhile. */
  const previewStale = $derived.by(() => {
    const L = live.layout;
    const core = app.core;
    if (!L || !core) return false;
    return (
      L.turns !== app.turns ||
      L.strands !== app.wire.strands ||
      L.stack !== app.stack ||
      L.bare_mm !== app.wire.diameter_mm ||
      L.od_mm !== core.od_mm ||
      L.id_mm !== core.id_mm ||
      L.ht_mm !== core.ht_mm
    );
  });

  // Wire size presets: the select shows the preset the bare diameter matches.
  const preset = $derived(matchPreset(app.wire.diameter_mm));
  const nearAwg = $derived(preset ? null : nearestAwg(app.wire.diameter_mm));
  function setPreset(id: string) {
    const p = presetById(id);
    if (p) app.wire.diameter_mm = p.d;
  }

  // Inline input checks: a red line for values the engine cannot use, a muted line for values
  // outside the usual range. Comparisons of inputs only; no physics here.
  interface Hint {
    text: string;
    bad: boolean;
  }
  const err = (text: string): Hint => ({ text, bad: true });
  const note = (text: string): Hint => ({ text, bad: false });
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const pos = (v: unknown) => num(v) && v > 0;
  const whole = (v: unknown) => num(v) && Number.isInteger(v) && v >= 1;
  const v1 = (x: number) => (num(x) ? String(+x.toPrecision(6)) : '-');

  const chk = $derived.by(() => {
    const v = app.conv;
    const op = app.op;
    const w = app.wire;
    const buck = v.topology !== 'boost';
    const boost = v.topology !== 'buck';
    const range = (lo: number, hi: number, what: string, unit: string): Hint | null => {
      if (!pos(lo) || !pos(hi)) return err(`${what} must be above 0 ${unit}.`);
      if (lo > hi) return err(`${what} min is above ${what} max.`);
      return null;
    };
    const opRange = (x: number, lo: number, hi: number, what: string): Hint | null => {
      if (!pos(x)) return err(`${what} must be above 0 V.`);
      if (num(lo) && num(hi) && lo <= hi && (x < lo || x > hi)) return note(`Outside the converter range ${v1(lo)} to ${v1(hi)} V.`);
      return null;
    };
    let opMode: Hint | null = null;
    if (pos(op.vin) && pos(op.vout)) {
      if (v.topology === 'buck' && op.vin <= op.vout) opMode = note('Vin is not above Vout: not a buck point.');
      if (v.topology === 'boost' && op.vin >= op.vout) opMode = note('Vin is not below Vout: not a boost point.');
    }
    return {
      stack: whole(app.stack) ? null : err('Stacked cores must be a whole number, 1 or more.'),
      al: app.alOverrideOn && !pos(app.alOverride) ? err('Enter a measured AL above 0 nH/N², or turn it off.') : null,
      alTol: num(app.alTolPct) && app.alTolPct > -100 ? null : err('The AL tolerance must be above -100 %.'),
      mu: pos(app.muFactor) ? null : err('The %µ multiplier must be above 0.'),
      turns: whole(app.turns) ? null : err('Turns must be a whole number, 1 or more.'),
      wire: pos(w.diameter_mm) ? null : err('Enter a wire diameter above 0 mm.'),
      strands: whole(w.strands) ? null : err('Strands must be a whole number, 1 or more.'),
      build: num(w.build_mm) && w.build_mm >= 0 ? null : err('The insulation build cannot be negative.'),
      cuTemp: app.cuTempAuto || (num(app.cuTemp) && app.cuTemp >= -55 && app.cuTemp <= 250) ? null : err('Enter a copper temperature from -55 to 250 °C.'),
      vin: range(v.vin_min, v.vin_max, 'Vin', 'V'),
      vout: range(v.vout_min, v.vout_max, 'Vout', 'V'),
      iout: pos(v.iout_max) ? null : err('Iout max must be above 0 A.'),
      pmax: pos(v.p_max) ? null : err('Pmax must be above 0 W.'),
      fsw: !pos(v.fsw_hz)
        ? err('fsw must be above 0 kHz.')
        : v.fsw_hz < 10e3 || v.fsw_hz > 500e3
          ? note('Outside the usual range of 10 to 500 kHz.')
          : null,
      eta: !boost || (num(v.eta_boost) && v.eta_boost > 0 && v.eta_boost <= 1) ? null : err('η must be above 0 and at most 1.'),
      ocp: pos(v.ocp_a) ? null : err('OCP must be above 0 A.'),
      kBuck: !buck || pos(v.k_buck_max) ? null : err('The K limit must be above 0.'),
      kBoost: !boost || pos(v.k_boost_max) ? null : err('The K limit must be above 0.'),
      amb: num(v.t_amb_c) && v.t_amb_c >= -55 && v.t_amb_c <= 200 ? null : err('Enter an ambient temperature from -55 to 200 °C.'),
      dt: pos(v.dt_max_c) ? null : err('ΔT max must be above 0 °C.'),
      j: pos(v.j_max_a_mm2) ? null : err('The current density limit must be above 0 A/mm².'),
      muMin: pos(v.mu_min_pct) ? null : err('%µ min must be above 0 %.'),
      opVin: opRange(op.vin, v.vin_min, v.vin_max, 'Vin'),
      opVout: opRange(op.vout, v.vout_min, v.vout_max, 'Vout'),
      opMode,
      opIout: !pos(op.iout)
        ? err('Iout must be above 0 A.')
        : pos(v.iout_max) && op.iout > v.iout_max
          ? note(`Above Iout max (${v1(v.iout_max)} A).`)
          : null,
    };
  });

  /** Number of red hints per group, shown on the group header while it is collapsed. */
  const groupBad = $derived.by(() => {
    const k = chk;
    const n = (...h: (Hint | null)[]) => h.filter((x) => x?.bad).length;
    return {
      core: n(k.stack, k.al, k.alTol, k.mu),
      winding: n(k.turns, k.wire, k.strands, k.build, k.cuTemp),
      conv: n(k.vin, k.vout, k.iout, k.pmax, k.fsw, k.eta, k.ocp, k.kBuck, k.kBoost),
      op: n(k.opVin, k.opVout, k.opMode, k.opIout),
      limits: n(k.amb, k.dt, k.j, k.muMin),
      solver: 0,
    } as Record<string, number>;
  });
</script>

{#snippet head(id: string, title: string, summary: string)}
  {@const bad = groupBad[id] ?? 0}
  <button class="head" onclick={() => (open[id] = !open[id])} aria-expanded={open[id]}>
    <svg class="chev" class:open={open[id]} viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
    <span class="t">{title}</span>
    {#if !open[id]}
      {#if bad}
        <span class="sum bad" title="Open the group to see the {bad === 1 ? 'input' : 'inputs'} to fix">{bad === 1 ? '1 input to fix' : `${bad} inputs to fix`}</span>
      {:else}
        <span class="sum">{summary}</span>
      {/if}
    {/if}
  </button>
{/snippet}

{#snippet hint(h: Hint | null)}
  {#if h}<p class="check" class:bad={h.bad} aria-live="polite">{h.text}</p>{/if}
{/snippet}

<aside>
  <section>
    {@render head('core', 'Core', `${app.stack > 1 ? app.stack + '× ' : ''}${app.coreId}`)}
    {#if open.core}
      <div class="gbody">
        <CoreSearch current={app.coreId} onpick={pickCore} />
        <CorePicker value={app.coreId} onchange={pickCore} />
        <div class="pv" bind:clientWidth={pvW}>
          {#if preview}
            <button
              class="preview"
              class:stale={previewStale}
              aria-busy={previewStale}
              onclick={() => (app.tab = 'overview')}
              title={previewStale ? 'Updating the preview. Open the overview' : 'Open the overview'}
              aria-label="Core preview of {app.stack > 1 ? `${app.stack}× ` : ''}{app.coreId}, N {app.turns}. Open the overview"
            >
              {@html preview.svg}
            </button>
          {:else}
            <div class="preview empty" style:height="{previewW + 33}px"><span>{live.error ? 'No preview for these inputs.' : 'Computing the winding…'}</span></div>
          {/if}
        </div>
        {#if app.material?.description}<p class="hint">{app.material.description}</p>{/if}
        <NumField label="Stacked cores" bind:value={app.stack} min={1} max={6} step={1} />
        {@render hint(chk.stack)}
        <label class="chk">
          <input type="checkbox" bind:checked={app.alOverrideOn} />
          <span>Use measured AL for the stack</span>
        </label>
        <NumField label="AL (stack)" unit="nH/N²" bind:value={app.alOverride} min={1} max={600} step={1} disabled={!app.alOverrideOn} />
        {@render hint(chk.al)}
        <NumField
          label="AL tolerance"
          unit="%"
          bind:value={app.alTolPct}
          min={-20}
          max={20}
          step={1}
          hint={`Shifts AL to a corner of its spread. ${app.core ? `${app.core.id}: ±${app.core.al_tol_pct} %` : 'Catalog: ±10 %, mix -2 ±5 %'} (catalog printed p.4). With a measured AL, enter only the measurement uncertainty.`}
        />
        {@render hint(chk.alTol)}
        <label class="sel">
          <span>DC bias fit</span>
          <select bind:value={app.biasFit}>
            {#each app.material?.dc_bias ?? [] as f}<option value={f.id}>{f.id}</option>{/each}
          </select>
        </label>
        <NumField label="%µ multiplier" bind:value={app.muFactor} min={0.7} max={1.2} step={0.005} digits={3} hint="Scales the DC-bias curve. Catalog curve tolerance +20 % / -10 % (printed p.4)." />
        {@render hint(chk.mu)}
      </div>
    {/if}
  </section>

  <section>
    {@render head('winding', 'Winding', `N ${app.turns} · ${app.wire.strands}× ${wireMm(app.wire.diameter_mm)} mm`)}
    {#if open.winding}
      <div class="gbody">
        <NumField label="Turns" bind:value={app.turns} min={1} max={200} step={1} />
        {@render hint(chk.turns)}
        <NumField label="Wire diameter (bare)" unit="mm" bind:value={app.wire.diameter_mm} min={0.05} max={3} step={0.01} />
        {@render hint(chk.wire)}
        <label class="sel">
          <span>Standard size</span>
          <select
            value={preset?.id ?? ''}
            onchange={(e) => setPreset((e.currentTarget as HTMLSelectElement).value)}
            title="Sets the bare diameter. AWG: d = 0.127 · 92^((36 − n)/39) mm."
          >
            {#if !preset}<option value="">{nearAwg ? `Custom, near AWG ${nearAwg.awg}` : 'Custom'}</option>{/if}
            {#each PRESET_GROUPS as g}
              <optgroup label={g.label}>
                {#each g.items as w}<option value={w.id}>{w.label}</option>{/each}
              </optgroup>
            {/each}
          </select>
        </label>
        <NumField label="Strands in parallel" bind:value={app.wire.strands} min={1} max={20} step={1} />
        {@render hint(chk.strands)}
        <NumField label="Insulation build" unit="mm" bind:value={app.wire.build_mm} min={0} max={0.3} step={0.005} digits={3} hint="Added to the bare diameter (overall = bare + build)." slider={false} />
        {@render hint(chk.build)}
        <label class="chk" title="Rdc at the operating temperature: ambient + rise, solved at every operating point (the rise depends on the copper loss).">
          <input type="checkbox" bind:checked={app.cuTempAuto} />
          <span>Copper at ambient + temperature rise</span>
        </label>
        <NumField
          label="Copper temperature"
          unit="°C"
          bind:value={app.cuTemp}
          min={20}
          max={150}
          step={1}
          slider={false}
          disabled={app.cuTempAuto}
          hint={app.cuTempAuto ? 'Not used: the copper follows ambient + rise.' : 'Rdc at this fixed temperature. Winding-table Rdc values are at 20 °C.'}
        />
        {@render hint(chk.cuTemp)}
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
        {@render hint(chk.vin)}
        <NumField label="Vout min" unit="V" bind:value={app.conv.vout_min} min={0.5} max={100} step={0.1} slider={false} />
        <NumField label="Vout max" unit="V" bind:value={app.conv.vout_max} min={0.5} max={100} step={0.1} slider={false} />
        {@render hint(chk.vout)}
        <NumField label="Iout max" unit="A" bind:value={app.conv.iout_max} min={0.1} max={30} step={0.05} />
        {@render hint(chk.iout)}
        <NumField label="Pmax" unit="W" bind:value={app.conv.p_max} min={1} max={1000} step={1} />
        {@render hint(chk.pmax)}
        <NumField label="fsw" unit="kHz" bind:value={() => app.conv.fsw_hz / 1000, (v) => (app.conv.fsw_hz = v * 1000)} min={10} max={500} step={1} />
        {@render hint(chk.fsw)}
        {#if c.topology !== 'buck'}<NumField label="Boost efficiency η" bind:value={app.conv.eta_boost} min={0.5} max={1} step={0.01} slider={false} />{/if}
        {@render hint(chk.eta)}
        <NumField label="OCP" unit="A" bind:value={app.conv.ocp_a} min={0.5} max={60} step={0.1} slider={false} />
        {@render hint(chk.ocp)}
        {#if c.topology !== 'boost'}<NumField label="K limit, buck" bind:value={app.conv.k_buck_max} min={0.05} max={1.5} step={0.01} slider={false} />{/if}
        {@render hint(chk.kBuck)}
        {#if c.topology !== 'buck'}<NumField label="K limit, boost" bind:value={app.conv.k_boost_max} min={0.05} max={1.5} step={0.01} slider={false} />{/if}
        {@render hint(chk.kBoost)}
        <button class="ghost wide" onclick={() => (app.conv = defaultConverter())}>Reset to report defaults</button>
      </div>
    {/if}
  </section>

  <section>
    {@render head('op', 'Custom point', `${app.op.vin} V → ${app.op.vout} V, ${app.op.iout} A`)}
    {#if open.op}
      <div class="gbody">
        <NumField label="Vin" unit="V" bind:value={app.op.vin} min={c.vin_min} max={c.vin_max} step={0.1} />
        {@render hint(chk.opVin)}
        <NumField label="Vout" unit="V" bind:value={app.op.vout} min={c.vout_min} max={c.vout_max} step={0.1} />
        {@render hint(chk.opVout)}
        {@render hint(chk.opMode)}
        <NumField label="Iout" unit="A" bind:value={app.op.iout} min={0} max={c.iout_max} step={0.05} />
        {@render hint(chk.opIout)}
      </div>
    {/if}
  </section>

  <section>
    {@render head('limits', 'Ambient and limits', `Ta ${c.t_amb_c} °C · ΔT ${c.dt_max_c} °C · J ${c.j_max_a_mm2} A/mm² · %µ ${c.mu_min_pct}`)}
    {#if open.limits}
      <div class="gbody">
        <NumField label="Ambient temperature" unit="°C" bind:value={app.conv.t_amb_c} min={-40} max={125} step={1} slider={false} hint="Default 25 °C, as the Micrometals design software (catalog printed p.37). The core runs at ambient + rise, and so does the copper when it follows the rise." />
        {@render hint(chk.amb)}
        <NumField label="ΔT max" unit="°C" bind:value={app.conv.dt_max_c} min={5} max={100} step={1} slider={false} hint="Default 40 °C, as the Micrometals design software (catalog printed p.37)." />
        {@render hint(chk.dt)}
        <NumField label="Current density max" unit="A/mm²" bind:value={app.conv.j_max_a_mm2} min={1} max={20} step={0.5} slider={false} />
        {@render hint(chk.j)}
        <NumField label="%µ min at Ipk" unit="%" bind:value={app.conv.mu_min_pct} min={5} max={95} step={1} slider={false} hint="Default 40 %, as the Micrometals design software (catalog printed p.37)." />
        {@render hint(chk.muMin)}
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
    white-space: nowrap;
    flex: 0 0 auto;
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
  .sum.bad {
    color: var(--bad);
    font-family: var(--sans);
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
  .check {
    margin: 0 0 4px;
    font-size: 11.5px;
    line-height: 1.4;
    color: var(--muted);
  }
  .check.bad {
    color: var(--bad);
  }
  .pv {
    margin: 8px 0 2px;
  }
  .preview {
    display: flex;
    justify-content: center;
    align-items: center;
    width: 100%;
    padding: 4px;
    background: transparent;
    border: 1px solid var(--line);
    border-radius: var(--r-box);
  }
  button.preview {
    cursor: pointer;
  }
  button.preview:hover {
    background: var(--hover);
    border-color: var(--line-strong);
  }
  .preview :global(svg) {
    display: block;
    max-width: 100%;
    height: auto;
    transition: opacity 120ms ease-out;
  }
  /* Dimmed only when the layout lags for longer than an ordinary update. */
  .preview.stale :global(svg) {
    opacity: 0.4;
    transition-delay: 250ms;
  }
  .preview.empty {
    font-size: 11.5px;
    color: var(--muted);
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
