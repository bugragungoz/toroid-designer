<script lang="ts">
  import { app, useCall } from '../lib/state.svelte';
  import type { DataCheck, MuCurve, EffectiveCore } from '../lib/types';
  import { isTauri, openDataDir } from '../lib/api';
  import { lineOption, type Palette } from '../lib/chart';
  import { fx, sig } from '../lib/format';
  import { notify } from '../lib/notify.svelte';
  import Chart from '../components/Chart.svelte';
  import { FIT_H_MAX_OE } from '../lib/draw/waveform';
  import DataTable from '../components/DataTable.svelte';

  const checks = useCall<DataCheck[]>(() => (app.design ? { cmd: 'data_checks', args: { design: app.design } } : null));
  const mu = useCall<MuCurve[]>(() => (app.design ? { cmd: 'mu_curves', args: { design: app.design, h_min: 1, h_max: FIT_H_MAX_OE, n: 300 } } : null));
  const ec = useCall<EffectiveCore>(() => (app.design ? { cmd: 'effective_core', args: { design: app.design } } : null));

  const m = $derived(app.material);
  const c = $derived(app.core);

  function muChart(p: Palette, t: boolean) {
    const cs = mu.data;
    if (!cs || !m) return null;
    // Curves end where the catalog graphs end; the axis keeps the whole decade.
    const chk = m.dc_bias_check;
    const cat = m.dc_bias_check_catalog;
    return lineOption(
      p,
      {
        title: `%Initial permeability vs DC bias, ${m.name}`,
        xName: 'H - DC magnetizing force (Oe)',
        yName: '% Initial permeability (%µi)',
        xLog: true,
        xMin: 1,
        xMax: 1000,
        yMin: 0,
        yMax: 110,
        series: cs.map((x, i) => ({ name: `${x.id} fit`, data: x.h_oe.map((h, k) => [h, x.mu_pct[k]] as [number, number]), style: i })),
        points: chk
          ? [
              { x: chk.h_oe, y: chk.nominal_pct, label: `nominal ${chk.nominal_pct} %` },
              ...(chk.min_pct != null ? [{ x: chk.h_oe, y: chk.min_pct, label: `min ${chk.min_pct} %` }] : []),
              ...(cat ? [{ x: cat.h_oe, y: cat.nominal_pct, label: `catalog ${cat.nominal_pct} %` }] : []),
            ]
          : [],
        legend: 'inside',
      },
      t,
    );
  }

  const checkRows = $derived(
    (checks.data ?? []).map((d) => [
      d.label, sig(d.model, 5), sig(d.reference, 5), d.unit,
      { text: `${d.deviation_pct >= 0 ? '+' : ''}${fx(d.deviation_pct, 2)} %`, cls: Math.abs(d.deviation_pct) <= 0.5 ? 'pass' : Math.abs(d.deviation_pct) <= 5 ? '' : 'fail' },
      { text: d.source, cls: 'dim' },
    ]),
  );

  async function openDir() {
    const d = await openDataDir();
    if (d) notify(`Data folder: ${d}`);
  }
  async function reload() {
    await app.reloadLibrary();
    notify(`Library: ${app.lib?.materials.length} materials, ${app.lib?.cores.length} cores${app.lib?.errors.length ? `, ${app.lib.errors.length} errors` : ''}`, !!app.lib?.errors.length);
  }
</script>

<div class="grid2">
  <div class="stack">
    {#if m}
      <section class="info">
        <h3>Material {m.name}</h3>
        <div class="kv">
          <span>Vendor · colour code</span><b>{m.vendor} · {m.color_code}</b>
          <span>µi</span><b>{m.mu_i}</b>
          {#each m.dc_bias as f}
            <span>DC bias '{f.id}'</span><b>{f.label}<br /><small>{Object.entries(f).filter(([k]) => 'abcde'.includes(k) && k.length === 1).map(([k, v]) => `${k}=${v}`).join(', ')}</small><br /><small class="src">{f.source}</small></b>
          {/each}
          <span>Core loss</span><b>{Object.entries(m.core_loss).filter(([k]) => k.length === 1).map(([k, v]) => `${k}=${v}`).join(', ')}<br /><small class="src">{m.core_loss.source}</small></b>
          <span>Temperature rise</span><b>ΔT = {m.thermal.factor}·(P/SA)^{m.thermal.exponent}<br /><small class="src">{m.thermal.source}</small></b>
          {#if m.thermal.aging_c != null}
            <span>Thermal aging</span><b>Evaluate from {m.thermal.aging_c} °C core temperature<br /><small class="src">{m.thermal.aging_source ?? ''}</small></b>
          {/if}
        </div>
      </section>
    {/if}
    {#if c}
      <section class="info">
        <h3>Core {c.id} (single piece)</h3>
        <div class="kv">
          <span>OD / ID / HT nominal</span><b>{c.od_mm} / {c.id_mm} / {c.ht_mm} mm</b>
          <span>Coated limits</span><b>OD ≤ {c.od_max_coated_mm} · ID ≥ {c.id_min_coated_mm} · HT ≤ {c.ht_max_coated_mm} mm</b>
          <span>Tolerance (in)</span><b>±{c.tol_in.od} / ±{c.tol_in.id} / ±{c.tol_in.ht}</b>
          <span>AL</span><b>{c.al_nh} nH/N² ±{c.al_tol_pct} %</b>
          <span>le · Ae · Ve</span><b>{c.le_cm} cm · {c.ae_cm2} cm² · {c.ve_cm3} cm³</b>
          <span>WA · SA · MLT</span><b>{c.wa_cm2} cm² · {c.sa_cm2} cm² · {c.mlt_cm} cm</b>
          {#each Object.entries(c.sources) as [k, v]}<span class="src">{k}</span><b class="src">{v}</b>{/each}
        </div>
      </section>
    {/if}
    {#if ec.data}
      <section class="info">
        <h3>Effective core (n = {ec.data.stack})</h3>
        <div class="kv">
          <span>AL used / nominal</span><b>{fx(ec.data.al_nh, 2)} / {fx(ec.data.al_nominal_nh, 2)} nH/N²</b>
          <span>le · Ae · Ve</span><b>{ec.data.le_cm} cm · {fx(ec.data.ae_cm2, 3)} cm² · {fx(ec.data.ve_cm3, 3)} cm³</b>
          <span>OD · ID · HT</span><b>{ec.data.od_mm} · {ec.data.id_mm} · {fx(ec.data.ht_mm, 2)} mm</b>
          <span>MLT (MLT1 + 2·HT1·(n−1))</span><b>{fx(ec.data.mlt_cm, 3)} cm</b>
          <span>SA (SA1 + π(OD+ID)·HT1·(n−1))</span><b>{fx(ec.data.sa_cm2, 2)} cm²</b>
          <span>µ implied by AL</span><b>{fx(ec.data.mu_from_al, 2)}</b>
        </div>
      </section>
    {/if}
  </div>
  <div class="stack">
    <Chart title="%µ vs H, fits and datasheet points" build={muChart} height={380}
      csv={() => mu.data ? { header: ['H_Oe', ...mu.data.map((x) => `${x.id}_pct`)], rows: mu.data[0].h_oe.map((h, k) => [h, ...mu.data!.map((x) => x.mu_pct[k])]) } : null}
      note="Points: datasheet / catalog values at 50 Oe. For -26 the catalog fit gives 50.8 % while the T90-26 datasheet lists 55.2 % nominal and 47.4 % minimum." />
    <DataTable title="Model vs. datasheet check points" header={['Check', 'Model', 'Reference', 'Unit', 'Deviation', 'Source']} rows={checkRows} />
    <section class="info">
      <h3>Library</h3>
      <p class="muted">
        {app.lib?.materials.length} materials, {app.lib?.cores.length} cores.
        {#if isTauri}
          Extra JSON files are read from <code>materials/</code> and <code>cores/</code> in:
          {#each app.dirs as d}<br /><code>{d}</code>{/each}
        {:else}
          Browser build: built-in data only.
        {/if}
      </p>
      {#each app.lib?.errors ?? [] as e}<p class="err">{e}</p>{/each}
      <div class="row">
        {#if isTauri}<button onclick={openDir}>Open user data folder</button>{/if}
        <button class="ghost" onclick={reload}>Reload library</button>
        <button class="ghost" onclick={() => app.resetInputs()}>Reset all inputs</button>
      </div>
    </section>
  </div>
</div>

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
    margin: 0 0 8px;
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  .kv {
    display: grid;
    grid-template-columns: 200px 1fr;
    gap: 5px 14px;
    font-size: 12.5px;
  }
  .kv span {
    color: var(--fg-2);
  }
  .kv b {
    font: 400 12.5px var(--mono);
    overflow-wrap: anywhere;
  }
  small {
    font-size: 11px;
  }
  .src {
    color: var(--muted) !important;
    font-family: var(--sans) !important;
    font-size: 11.5px !important;
  }
  .row {
    display: flex;
    gap: 8px;
    margin-top: 8px;
  }
  p {
    font-size: 12.5px;
    margin: 0;
  }
  code {
    font: 11.5px var(--mono);
    color: var(--fg-2);
  }
  .err {
    color: var(--bad);
  }
</style>
