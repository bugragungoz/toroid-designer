<script lang="ts">
  import { app, useCall } from '../lib/state.svelte';
  import type { LossSummary, Solution, EffectiveCore } from '../lib/types';
  import { fx, milli, sig, toCsv, wholeTurns, within } from '../lib/format';
  import { exportFile } from '../lib/export';
  import { notify } from '../lib/notify.svelte';
  import DataTable from '../components/DataTable.svelte';

  const q = useCall<LossSummary>(() =>
    app.design
      ? { cmd: 'losses', args: { design: app.design, converter: app.conv, opts: app.opts, op: app.op } }
      : null,
  );
  const ecq = useCall<EffectiveCore>(() => (app.design ? { cmd: 'effective_core', args: { design: app.design } } : null));

  const L = $derived(q.data);
  const ec = $derived(ecq.data);

  const cols = $derived(
    L
      ? ([
          ['Buck worst ripple', L.buck_ripple],
          ['Boost max current', L.boost_current],
          ['Custom point', L.custom],
        ] as [string, Solution][]).filter(([, s]) => s.valid)
      : [],
  );

  function fitFormula(): string {
    const f = app.design?.material.dc_bias.find((x) => x.id === app.biasFit) ?? app.design?.material.dc_bias[0];
    if (!f) return '';
    return f.model === 'rational_sqrt' ? '√((a + cH + eH²)/(1 + bH + dH²))' : '1/(a + b·H^c) + d';
  }

  function lines(s: Solution): [string, string][] {
    const st = s.steps[0];
    const n = app.turns;
    const le = ec?.le_cm ?? 0;
    const mu = app.muFactor !== 1 ? ` × ${app.muFactor}` : '';
    const out: [string, string][] = [
      ['L0', `AL·N² = ${sig(s.al_nh, 5)}·${n}² = ${fx(s.l0_uh, 2)} µH`],
    ];
    const seedTxt =
      app.seed === 'target_k'
        ? `IL·(1 + K/2) = ${fx(s.il, 3)}·(1 + ${s.k_target}/2) = ${fx(st.ipk, 3)} A`
        : `IL + ΔI(L0)/2 = ${fx(st.ipk, 3)} A`;
    out.push(['Ipk (seed)', seedTxt]);
    out.push(['H', `0.4·π·N·Ipk/le = 0.4·π·${n}·${fx(st.ipk, 3)}/${le} = ${fx(st.h_oe, 3)} Oe`]);
    out.push(['%µ', `${fitFormula()}${mu} = ${fx(st.mu_pct, 2)} %`]);
    out.push(['µeff', `µi·%µ/100 = ${app.design?.material.mu_i}·${fx(st.mu_pct, 2)}/100 = ${fx(st.mu_eff, 2)}`]);
    out.push(['Leff', `L0·%µ/100 = ${fx(s.l0_uh, 2)}·${fx(st.mu_pct, 2)}/100 = ${fx(st.l_uh, 3)} µH`]);
    const fsw = app.conv.fsw_hz;
    out.push([
      'ΔI',
      s.mode === 'buck'
        ? `(Vin − Vout)·D/(fsw·Leff) = (${s.op.vin} − ${s.op.vout})·${fx(s.duty, 4)}/(${fsw}·${fx(st.l_uh, 3)} µ) = ${fx(st.di, 4)} A`
        : `Vin·D/(fsw·Leff) = ${s.op.vin}·${fx(s.duty, 4)}/(${fsw}·${fx(st.l_uh, 3)} µ) = ${fx(st.di, 4)} A`,
    ]);
    out.push(['K', `ΔI/IL = ${fx(st.di, 4)}/${fx(s.il, 4)} = ${fx(st.k, 4)}`]);
    return out;
  }

  function stepRows(s: Solution) {
    return s.steps.map((t) => [
      t.iter, fx(t.ipk, 4), fx(t.h_oe, 3), fx(t.mu_pct, 3), fx(t.l_uh, 3), fx(t.di, 4), fx(t.k, 4),
      t.rel_change === null ? '-' : t.rel_change.toExponential(2),
    ]);
  }
  function stepCsv(s: Solution) {
    return s.steps.map((t) => [t.iter, t.ipk, t.h_oe, t.mu_pct, t.mu_eff, t.l_uh, t.di, t.k, t.rel_change]);
  }

  /** Mode K = ΔI_max / IL_max over the whole Vin-Vout range of the point's mode (TPS55289).
   *  This is what the limit is checked against; the point K = ΔI / IL is information only. */
  function modeK(s: Solution): number {
    const e = L?.envelope;
    const m = s.mode === 'boost' ? e?.boost : e?.buck;
    return m?.k_mode ?? NaN;
  }
  function kCls(s: Solution) {
    // Same rounding tolerance as the engine's acceptance checks (5e-4 relative).
    const k = modeK(s);
    return Number.isFinite(k) ? (within(k, s.k_target) ? 'pass' : 'fail') : '';
  }
  function cls(id: string) {
    const c = L?.checks.find((x) => x.id === id);
    return c ? (c.pass ? 'ok' : 'bad') : '';
  }

  const summaryFields: [string, (s: Solution) => number, string][] = [
    ['Mode', () => 0, ''],
    ['Vin', (s) => s.op.vin, 'V'],
    ['Vout', (s) => s.op.vout, 'V'],
    ['Iout', (s) => s.iout, 'A'],
    ['Pout', (s) => s.pout, 'W'],
    ['D', (s) => s.duty, ''],
    ['IL', (s) => s.il, 'A'],
    ['V·ton', (s) => s.vton_vs * 1e6, 'µVs'],
    ['L0', (s) => s.l0_uh, 'µH'],
    ['Ipk', (s) => s.ipk, 'A'],
    ['H', (s) => s.h_oe, 'Oe'],
    ['%µ', (s) => s.mu_pct, '%'],
    ['µeff', (s) => s.mu_eff, ''],
    ['Leff', (s) => s.l_uh, 'µH'],
    ['ΔI', (s) => s.di, 'A'],
    ['Point K = ΔI/IL (info)', (s) => s.k, ''],
    ['Mode K = ΔImax/ILmax', (s) => modeK(s), ''],
    ['K limit (mode K)', (s) => s.k_target, ''],
    ['Ivalley', (s) => s.ivalley, 'A'],
    ['Irms', (s) => s.irms, 'A'],
    ['ΔB (p-p)', (s) => s.delta_b_g, 'G'],
    ['Bpk = ΔB/2', (s) => s.bpk_g, 'G'],
    ['Core loss density', (s) => s.core_loss_mw_cm3, 'mW/cm³'],
    ['P core', (s) => s.p_core_mw, 'mW'],
    ['Copper temperature', (s) => s.cu_temp_c, '°C'],
    ['Rdc at the copper temperature', (s) => milli(s.rdc_ohm), 'mΩ'],
    ['P copper (DC)', (s) => s.p_cu_mw, 'mW'],
    ['P total', (s) => s.p_total_mw, 'mW'],
    ['ΔT', (s) => s.dt_c, '°C'],
    ['Core temperature = ambient + ΔT', (s) => s.t_core_c, '°C'],
    ['J', (s) => s.j_a_mm2, 'A/mm²'],
    ['Energy ½LIpk²', (s) => s.energy_uj, 'µJ'],
    ['Iterations', (s) => s.steps.length, ''],
  ];

  async function exportAll() {
    if (!L) return;
    const header = ['Quantity', 'Unit', ...cols.map((c) => c[0])];
    const rows = summaryFields.map(([name, f, u]) => [
      name, u, ...cols.map(([, s]) => (name === 'Mode' ? s.mode : f(s))),
    ]);
    const path = await exportFile('operating points', 'csv', toCsv(header, rows));
    if (path) notify(`Saved ${path}`);
  }
</script>

{#if q.error}<p class="err">{q.error}</p>{/if}
{#if L && ec}
  {@const env = L.envelope}
  <div class="cards">
    <div class="card"><span>L0</span><b>{fx(L.custom.l0_uh, 2)}</b><i>µH</i></div>
    <div class="card"><span>AL used</span><b>{fx(ec.al_nh, 1)}</b><i>nH/N² (nominal {fx(ec.al_nominal_nh, 0)})</i></div>
    <div class="card"><span>µ from AL</span><b>{fx(ec.mu_from_al, 1)}</b><i>µi = {app.design?.material.mu_i}</i></div>
    <div class="card {cls('k_buck')}">
      <span>K buck (ΔImax/ILmax)</span><b>{fx(env.buck?.k_mode, 3)}</b><i>limit {app.conv.k_buck_max}</i>
    </div>
    <div class="card {cls('k_boost')}">
      <span>K boost (ΔImax/ILmax)</span><b>{fx(env.boost?.k_mode, 3)}</b><i>limit {app.conv.k_boost_max}</i>
    </div>
    <div class="card {cls('ipk_ocp')}">
      <span>Ipk max</span><b>{fx(Math.max(env.boost?.ipk_max.value ?? 0, env.buck?.ipk_max.value ?? 0), 2)}</b><i>A, OCP {app.conv.ocp_a}</i>
    </div>
    <div class="card {cls('fit_full')}">
      <span>Passes / single layer / full</span><b>{L.winding.passes} / {L.winding.inner_capacity} / {fx(wholeTurns(L.winding.table_full_winding), 0)}</b><i>{L.checks.find((c) => c.id === 'fit_inner')?.at}</i>
    </div>
    <div class="card"><span>Stack geometry</span><b>{fx(ec.ae_cm2, 3)}</b><i>cm² Ae · le {ec.le_cm} cm · Ve {fx(ec.ve_cm3, 2)} cm³</i></div>
  </div>

  <div class="bar">
    <span class="muted">
      Method: <b>{app.iterate ? 'converged iteration (tol 0.01 %)' : 'first step only (report method)'}</b>.
      The K limit is checked against mode K (TPS55289: largest ΔI over the whole mode divided by its largest IL); point K = ΔI/IL is shown for information only.
    </span>
    <button onclick={exportAll}>Export all points (CSV)</button>
  </div>

  <div class="cols">
    {#each cols as [name, s]}
      <div class="col">
        <h2>{name}<em class="mode">{s.mode}</em></h2>
        <p class="sub">
          Vin {s.op.vin} V → Vout {s.op.vout} V, Iout {fx(s.iout, 3)} A · D {fx(s.duty, 4)} · IL {fx(s.il, 4)} A ·
          V·ton {fx(s.vton_vs * 1e6, 2)} µVs
        </p>
        <div class="formula">
          <div class="ftitle">Step 1 (hand-calculation path)</div>
          {#each lines(s) as [k, v]}
            <div class="fl"><span>{k}</span><code>{v}</code></div>
          {/each}
        </div>
        <DataTable
          title="Iteration · {name}"
          compact
          header={['#', 'Ipk A', 'H Oe', '%µ', 'Leff µH', 'ΔI A', 'K', 'ΔL/L']}
          rows={stepRows(s)}
          csvRows={stepCsv(s)}
          csvHeader={['#', 'Ipk A', 'H Oe', '%µ', 'µeff', 'Leff µH', 'ΔI A', 'K', 'ΔL/L']}
          highlight={s.steps.length - 1}
        />
        <div class="final">
          <div><span>Leff</span><b>{fx(s.l_uh, 3)} µH</b></div>
          <div><span>Ipk</span><b>{fx(s.ipk, 4)} A</b></div>
          <div><span>H</span><b>{fx(s.h_oe, 3)} Oe</b></div>
          <div><span>%µ</span><b>{fx(s.mu_pct, 2)} %</b></div>
          <div><span>ΔI</span><b>{fx(s.di, 4)} A</b></div>
          <div class={kCls(s)} title="Checked: ΔI_max / IL_max over the whole {s.mode} range (TPS55289)"><span>Mode K / limit</span><b>{fx(modeK(s), 4)} / {s.k_target}</b></div>
          <div class="info" title="Information only: ΔI / IL at this operating point. Not checked against the limit."><span>Point K = ΔI/IL</span><b>{fx(s.k, 4)}</b></div>
          <div><span>Bpk</span><b>{fx(s.bpk_g, 1)} G</b></div>
          <div><span>P core + Cu</span><b>{fx(s.p_core_mw, 0)} + {fx(s.p_cu_mw, 0)} mW</b></div>
          <div><span>ΔT</span><b>{fx(s.dt_c, 1)} °C</b></div>
          <div title="Copper temperature for Rdc, and core temperature = ambient + ΔT"><span>T copper · core</span><b>{fx(s.cu_temp_c, 1)} · {fx(s.t_core_c, 1)} °C</b></div>
          <div><span>Irms · J</span><b>{fx(s.irms, 3)} A · {fx(s.j_a_mm2, 2)} A/mm²</b></div>
        </div>
      </div>
    {/each}
  </div>
{/if}

<style>
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
    gap: 8px;
  }
  .card {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--r-box);
    padding: 9px 12px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .card span {
    font-size: 11px;
    color: var(--muted);
    letter-spacing: 0.04em;
  }
  .card b {
    font: 500 20px var(--mono);
    color: var(--fg);
  }
  .card i {
    font-style: normal;
    font-size: 11px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .card.ok {
    box-shadow: inset 2px 0 0 var(--ok);
  }
  .card.bad {
    box-shadow: inset 2px 0 0 var(--bad);
  }
  .card.bad b {
    color: var(--bad);
  }
  .bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    margin: 14px 0 10px;
    font-size: 12.5px;
  }
  .cols {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }
  @media (max-width: 1500px) {
    .cols {
      grid-template-columns: 1fr;
    }
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }
  h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .mode {
    font: 500 10.5px var(--mono);
    color: var(--bg);
    background: var(--fg-2);
    padding: 1px 6px;
    border-radius: 3px;
    font-style: normal;
  }
  .sub {
    margin: 0;
    font: 12px var(--mono);
    color: var(--muted);
  }
  .formula {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--r-box);
    padding: 8px 12px;
  }
  .ftitle {
    font-size: 11px;
    letter-spacing: 0.04em;
    color: var(--muted);
    margin-bottom: 4px;
  }
  .fl {
    display: grid;
    grid-template-columns: 76px 1fr;
    gap: 8px;
    padding: 2px 0;
    font-size: 12.5px;
  }
  .fl span {
    color: var(--fg-2);
  }
  .fl code {
    font: 12px var(--mono);
    color: var(--fg);
    overflow-wrap: anywhere;
  }
  .final {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px 12px;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--r-box);
    padding: 8px 12px;
  }
  .final div {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: 12.5px;
  }
  .final span {
    color: var(--muted);
  }
  .final b {
    font: 500 12.5px var(--mono);
  }
  .final .pass b {
    color: var(--ok);
  }
  .final .fail b {
    color: var(--bad);
  }
  .err {
    color: var(--bad);
  }
</style>
