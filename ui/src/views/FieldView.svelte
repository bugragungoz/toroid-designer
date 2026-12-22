<script lang="ts">
  // PCB & EMI: magnetic near field of the inductor on its board. Drag the inductor or the victim
  // loop; every change is solved again by the engine (`field`).
  import { app, defaultField, useCall, type PointKey } from '../lib/state.svelte';
  import { live } from '../lib/live.svelte';
  import type { CoreProfile, FieldResult, FieldVariant, Mount, ReturnTurn } from '../lib/types';
  import { drawBoard, drawSection, frameOf, sample, tesla, type Quantity } from '../lib/draw/field';
  import { lineOption, type Palette } from '../lib/chart';
  import { fx, sig, volts } from '../lib/format';
  import Chart from '../components/Chart.svelte';
  import Figure from '../components/Figure.svelte';
  import NumField from '../components/NumField.svelte';

  const s = $derived(app.field);
  let quantity = $state<Quantity>('b');

  const POINTS: [PointKey, string][] = [
    ['boost_current', 'Boost highest current'],
    ['boost_ripple', 'Boost worst ripple'],
    ['buck_ripple', 'Buck worst ripple'],
    ['custom', 'Custom point'],
  ];
  const points = $derived(POINTS.filter(([k]) => k === 'custom' || !live.losses || live.losses[k].valid));
  const pt = $derived(points.some(([k]) => k === app.overviewPoint) ? app.overviewPoint : points[0][0]);
  const sol = $derived(live.losses?.[pt] ?? null);
  /** Values only: every losses result brings new objects with the same numbers. */
  const opKey = $derived(pt === 'custom' ? JSON.stringify(app.op) : live.losses ? JSON.stringify(live.losses.reference[pt]) : '');
  const args = () => (app.design && opKey ? { design: app.design, converter: app.conv, op: JSON.parse(opKey), opts: app.opts, setup: app.field } : null);

  const q = useCall<FieldResult>(() => {
    const a = args();
    return a && { cmd: 'field', args: a };
  }, 60);
  const cq = useCall<FieldVariant[]>(() => {
    const a = args();
    return a && { cmd: 'field_compare', args: a };
  }, 600);
  const ipk = $derived(sol && Number.isFinite(sol.ipk) ? +sol.ipk.toPrecision(6) : 0);
  const pq = useCall<CoreProfile>(() => (app.design && ipk > 0 ? { cmd: 'core_profile', args: { design: app.design, i: ipk } } : null), 60);

  const r = $derived(q.data);

  // ---- Dragging on the map -------------------------------------------------------------------------
  let host = $state<HTMLElement>();
  let drag: { what: 'l' | 'v'; dx: number; dy: number } | null = null;
  let hover = $state('');
  let over = $state(false);

  function toMm(e: PointerEvent): [number, number] | null {
    const svg = host?.querySelector('svg');
    if (!svg || !r) return null;
    const b = svg.getBoundingClientRect();
    const f = frameOf(r.board);
    // The drawing keeps its proportions inside the element.
    const vb = svg.viewBox.baseVal;
    const k = Math.min(b.width / vb.width, b.height / vb.height);
    const px = (e.clientX - b.left - (b.width - vb.width * k) / 2) / k;
    const py = (e.clientY - b.top - (b.height - vb.height * k) / 2) / k;
    return [f.x0 + (px - f.left) / f.k, f.y1 - (py - f.top) / f.k];
  }
  function hit(x: number, y: number): 'l' | 'v' | null {
    const v = s.victim;
    if (Math.abs(x - v.x_mm) <= v.w_mm / 2 + 1.5 && Math.abs(y - v.y_mm) <= v.h_mm / 2 + 1.5) return 'v';
    if (r && Math.hypot(x - s.x_mm, y - s.y_mm) <= r.outline.wound_od_mm / 2) return 'l';
    return null;
  }
  function down(e: PointerEvent) {
    const m = toMm(e);
    const what = m && hit(...m);
    if (!m || !what) return;
    const at = what === 'l' ? app.field : app.field.victim;
    drag = { what, dx: at.x_mm - m[0], dy: at.y_mm - m[1] };
    host?.setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function move(e: PointerEvent) {
    const m = toMm(e);
    if (!m || !r) return;
    if (drag) {
      const at = drag.what === 'l' ? app.field : app.field.victim;
      const half = (x: number) => Math.round(x * 2) / 2;
      at.x_mm = half(Math.min(s.board_w_mm, Math.max(0, m[0] + drag.dx)));
      at.y_mm = half(Math.min(s.board_h_mm, Math.max(0, m[1] + drag.dy)));
      hover = `x ${at.x_mm} mm, y ${at.y_mm} mm`;
      return;
    }
    over = hit(...m) !== null;
    const v = sample(r.board, quantity === 'b' ? r.board.b_ut : r.board.bz_ut, m[0], m[1]);
    hover = Number.isFinite(v) ? `${tesla(v)} at x ${m[0].toFixed(1)}, y ${m[1].toFixed(1)} mm` : '';
  }

  // ---- Comparison ----------------------------------------------------------------------------------
  const MOUNT: Record<Mount, string> = { flat: 'Flat', upright: 'Upright' };
  const RET: Record<ReturnTurn, string> = { none: 'Single pass', face: 'Return over the face', outside: 'Return around the outside' };
  const rows = $derived(cq.data ? cq.data.slice(0, 6).sort((a, b) => a.coupling.v_mv - b.coupling.v_mv) : []);
  const now = $derived(rows.find((v) => v.mount === s.mount && v.return_turn === s.return_turn));
  /** Loop voltage without the plane over the voltage with it, for the arrangement in use. */
  const planeGain = $derived.by(() => {
    const other = cq.data?.[6];
    if (!now || !other) return 0;
    const [w, wo] = other.plane ? [other, now] : [now, other];
    return w.coupling.v_mv > 0 ? wo.coupling.v_mv / w.coupling.v_mv : 0;
  });
  function db(v: FieldVariant): string {
    if (!now || !(now.coupling.v_mv > 0) || !(v.coupling.v_mv > 0)) return '-';
    const x = 20 * Math.log10(v.coupling.v_mv / now.coupling.v_mv);
    return `${x > 0.05 ? '+' : x < -0.05 ? '−' : ''}${Math.abs(x).toFixed(1)} dB`;
  }
  function use(v: FieldVariant) {
    app.field.mount = v.mount;
    app.field.return_turn = v.return_turn;
  }

  // ---- Charts --------------------------------------------------------------------------------------
  function decay(p: Palette, t: boolean) {
    if (!r) return null;
    return {
      ...lineOption(p, {
        title: 'Highest |B| against distance',
        xName: 'Distance from the inductor centre [mm]',
        yName: '|B| [µT]',
        series: [{ name: '|B|', data: r.r_mm.map((x, i) => [x, r.b_r_ut[i]] as [number, number]) }],
        hlines: [{ value: 10, label: '10 µT' }],
        xMin: Math.floor(r.r_mm[0] ?? 0),
      }, t),
    };
  }
  function across(p: Palette, t: boolean) {
    const c = pq.data;
    if (!c) return null;
    return lineOption(p, {
      title: 'Flux density across the core',
      xName: 'Radius [mm]',
      yName: 'B at Ipk [mT]',
      y2Name: '%µ',
      yMin: 0,
      y2Min: 0,
      y2Max: 100,
      xMin: +c.r_mm[0].toFixed(2),
      xMax: +c.r_mm[c.r_mm.length - 1].toFixed(2),
      series: [
        { name: 'B', data: c.r_mm.map((x, i) => [x, c.b_mt[i]] as [number, number]) },
        { name: '%µ', data: c.r_mm.map((x, i) => [x, c.mu_pct[i]] as [number, number]), yAxis: 1, style: 1 },
      ],
    }, t);
  }

  const engineError = $derived(q.error ? q.error.replace(/^Error:\s*/, '') : '');
</script>

<p class="intro">
  Place the inductor and a sensitive loop (feedback or current-sense trace and its return) as on your board. The page shows how much
  noise the inductor's magnetic field puts into that loop, and which placement, mounting and wire ends lower it.
</p>
<div class="page">
  <div class="left">
    <div
      class="map"
      class:grab={over}
      class:stale={!!q.error}
      bind:this={host}
      role="application"
      aria-label="Board map. Drag the inductor or the victim loop, or type their positions."
      onpointerdown={down}
      onpointermove={move}
      onpointerup={() => (drag = null)}
      onpointercancel={() => (drag = null)}
      onpointerleave={() => (hover = '')}
    >
      {#if r}
        <Figure title="Field over the board" draw={(p) => drawBoard(r, s, quantity, p)} maxHeight={560}>
          {#snippet actions()}
            <span class="read">{hover || (q.busy ? 'Solving…' : 'Drag L or the loop')}</span>
            <select bind:value={quantity} aria-label="Quantity shown">
              <option value="b">|B| total</option>
              <option value="bz">|Bz| normal to the board</option>
            </select>
          {/snippet}
        </Figure>
      {:else}
        <div class="box wait">{engineError || 'Solving the field…'}</div>
      {/if}
    </div>
    {#if engineError && r}<p class="err">{engineError}. The picture belongs to the last valid input.</p>{/if}
  </div>

  <div class="right">
    <section class="box res" aria-label="Results">
      <div class="big">
        <span>Voltage induced in the victim loop</span>
        <b>{r ? volts(r.coupling.v_mv) : '-'}</b>
        <small>peak, at {fx(app.conv.fsw_hz / 1000, 0)} kHz{#if r}, from {sig(r.i1_a, 3)} A ripple fundamental{/if}</small>
        <small>Compare it with the signal on that trace: microvolts do not matter to a 1 V feedback line, but can to a millivolt current sense.</small>
      </div>
      <dl>
        <div><dt>Mutual inductance</dt><dd>{r ? `${sig(r.coupling.m_nh * 1000, 3)} pH` : '-'}</dd></div>
        <div><dt>|B| at the loop</dt><dd>{r ? tesla(r.coupling.b_victim_ut) : '-'}</dd></div>
        <div><dt>Below 10 µT beyond</dt><dd>{r ? (r.coupling.r10_mm === null ? 'board edge' : `${fx(r.coupling.r10_mm, 0)} mm`) : '-'}</dd></div>
      </dl>
    </section>

    <section class="box set">
      <h3>Inductor</h3>
      <div class="seg" role="radiogroup" aria-label="Mounting">
        {#each ['flat', 'upright'] as const as m}
          <button role="radio" aria-checked={s.mount === m} class:on={s.mount === m} onclick={() => (app.field.mount = m)}>{MOUNT[m]}</button>
        {/each}
      </div>
      <NumField label="Rotation" unit="°" bind:value={app.field.rot_deg} min={0} max={360} step={5} />
      <NumField label="Gap between winding ends" unit="°" bind:value={app.field.gap_deg} min={5} max={180} step={5} hint="Part of the core without wire, between the start and the end of the winding." />
      <label class="sel" title="A single pass around the core is also one turn around its axis. Taking the finish end back around the core cancels that turn.">
        <span>Wire ends</span>
        <select bind:value={app.field.return_turn}>
          {#each Object.entries(RET) as [k, l]}<option value={k}>{l}</option>{/each}
        </select>
      </label>
      <NumField label="Height above the board" unit="mm" bind:value={app.field.standoff_mm} min={0} max={15} step={0.5} />

      <h3>Copper plane</h3>
      <label class="chk"><input type="checkbox" bind:checked={app.field.plane} /><span>Solid plane under the inductor</span></label>
      {#if planeGain > 0}
        <p class="gain" class:off={!s.plane}>
          {#if planeGain >= 1.12}
            {s.plane ? 'The plane lowers' : 'A plane would lower'} the loop voltage {sig(planeGain, 2)} times ({(20 * Math.log10(planeGain)).toFixed(0)} dB).
          {:else if planeGain > 0.89}
            The plane makes no real difference for this loop.
          {:else}
            {s.plane ? 'The plane raises' : 'A plane would raise'} the voltage of this loop {sig(1 / planeGain, 2)} times.
          {/if}
        </p>
      {/if}
      {#if s.plane}
        <NumField label="Depth below the top side" unit="mm" bind:value={app.field.plane_depth_mm} min={0.1} max={2} step={0.1} slider={false} hint="0.2 mm: layer 2 of a usual 4-layer board. 1.6 mm: bottom of a 2-layer board." />
        <NumField label="Copper" unit="µm" bind:value={app.field.plane_cu_um} min={17} max={140} step={1} slider={false} />
        <label class="chk"><input type="checkbox" bind:checked={app.field.keepout} /><span>Opening below the inductor</span></label>
        {#if s.keepout}<NumField label="Opening margin" unit="mm" bind:value={app.field.keepout_mm} min={0} max={10} step={0.5} slider={false} />{/if}
      {/if}

      <details>
        <summary>Board, victim loop, operating point</summary>
        <NumField label="Board width" unit="mm" bind:value={app.field.board_w_mm} min={20} max={300} step={1} slider={false} />
        <NumField label="Board height" unit="mm" bind:value={app.field.board_h_mm} min={20} max={300} step={1} slider={false} />
        <NumField label="Inductor x" unit="mm" bind:value={app.field.x_mm} min={0} max={300} step={0.5} slider={false} />
        <NumField label="Inductor y" unit="mm" bind:value={app.field.y_mm} min={0} max={300} step={0.5} slider={false} />
        <NumField label="Loop x" unit="mm" bind:value={app.field.victim.x_mm} min={0} max={300} step={0.5} slider={false} />
        <NumField label="Loop y" unit="mm" bind:value={app.field.victim.y_mm} min={0} max={300} step={0.5} slider={false} />
        <NumField label="Loop width" unit="mm" bind:value={app.field.victim.w_mm} min={0.5} max={100} step={0.5} slider={false} hint="Area between a signal trace and its return, for example a feedback or current-sense pair." />
        <NumField label="Loop height" unit="mm" bind:value={app.field.victim.h_mm} min={0.5} max={100} step={0.5} slider={false} />
        <NumField label="Map height" unit="mm" bind:value={app.field.map_z_mm} min={0} max={20} step={0.5} slider={false} />
        <label class="sel">
          <span>Point</span>
          <select value={pt} onchange={(e) => (app.overviewPoint = (e.currentTarget as HTMLSelectElement).value as PointKey)}>
            {#each points as [k, l]}<option value={k}>{l}</option>{/each}
          </select>
        </label>
        <button class="ghost" onclick={() => (app.field = defaultField())}>Reset this page</button>
      </details>
    </section>
  </div>

  <section class="box cmp">
    <h3>Which arrangement is quieter here?</h3>
    <p class="sub">Same place, plane and loop. The order changes with the position of the loop. Differences under 1 dB are not significant. Click a row to use it.</p>
    {#if rows.length}
      <div class="scroll">
        <table>
          <thead><tr><th>Mounting</th><th>Wire ends</th><th class="num">Loop voltage</th><th class="num">Against now</th><th class="num">|B| at loop</th></tr></thead>
          <tbody>
            {#each rows as v (v.mount + v.return_turn)}
              <tr class:now={v === now} onclick={() => use(v)}>
                <td><button class="pick" onclick={() => use(v)}>{MOUNT[v.mount]}</button></td>
                <td>{RET[v.return_turn]}</td>
                <td class="num">{volts(v.coupling.v_mv)}</td>
                <td class="num">{v === now ? 'in use' : db(v)}</td>
                <td class="num">{tesla(v.coupling.b_victim_ut)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else}
      <p class="sub">{cq.error ? 'No comparison for this input.' : 'Solving the six arrangements…'}</p>
    {/if}
  </section>

  <div class="low">
  <div class="sec">
    {#if r}<Figure title="Section through the inductor" draw={(p) => drawSection(r, s, p)} maxHeight={600} />{/if}
  </div>
  <div class="stack">
    {#if r}
      <Chart title="Highest |B| against distance" build={decay} height={230} csv={() => r && { header: ['r_mm', 'B_peak_uT'], rows: r.r_mm.map((x, i) => [x, r.b_r_ut[i]]) }} />
    {/if}
    {#if pq.data}
      <Chart title="Flux density across the core at Ipk" build={across} height={230}
        note="The inner edge carries more field than the mean path the datasheet uses, so it saturates first."
        csv={() => pq.data && { header: ['r_mm', 'H_Oe', 'mu_pct', 'B_mT'], rows: pq.data.r_mm.map((x, i) => [x, pq.data!.h_oe[i], pq.data!.mu_pct[i], pq.data!.b_mt[i]]) }} />
    {/if}
  </div>
  </div>

  <details class="box lim">
    <summary>What this model covers, and what it leaves out</summary>
    <p>
      Solved in 3D at the switching frequency: the winding turn by turn with its gap and leads, the core with its permeability at the
      DC bias{#if r} (µr {fx(r.mu_r, 0)}){/if}, and the eddy currents in a plane of the board's size. The core part agrees with an independent
      finite element solution within 2 %, and the whole inductor on a board with an independent finite volume solution within 5 %.
      With a plane the loop voltage is within about 1 dB on boards up to 160 mm, except where it is almost zero.
    </p>
    <p>
      Left out: the switching loops and traces, the electric field of the SW nodes, other parts, cable and far-field radiation, and
      harmonics above fsw. In an FSBB those often dominate EMI, so use this page to compare arrangements, not to predict a compliance result.
    </p>
  </details>
</div>

<style>
  .intro {
    margin: 0 0 14px;
    max-width: 110ch;
    color: var(--fg-2);
  }
  .gain {
    margin: 2px 0 6px;
    padding: 6px 10px;
    border-left: 2px solid var(--accent);
    font-size: 12.5px;
  }
  .gain.off {
    border-left-color: var(--line-strong);
  }
  .page {
    display: grid;
    gap: 14px;
    grid-template-columns: minmax(0, 1fr) 320px;
    align-items: start;
  }
  .right {
    display: flex;
    flex-direction: column;
    gap: 14px;
    grid-row: 1 / span 2;
    grid-column: 2;
  }
  .lim {
    grid-column: 1 / -1;
  }
  .sec,
  .cmp,
  .left,
  .stack {
    min-width: 0;
  }
  .low {
    grid-column: 1 / -1;
    display: grid;
    gap: 14px;
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
  }
  .stack {
    display: grid;
    gap: 14px;
  }
  @media (min-width: 1250px) {
    .low {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
  }
  @media (max-width: 1000px) {
    .page {
      grid-template-columns: minmax(0, 1fr);
    }
    .right {
      grid-column: 1;
      grid-row: auto;
    }
  }
  .map {
    touch-action: none;
    user-select: none;
  }
  .map.grab {
    cursor: grab;
  }
  .stale {
    opacity: 0.5;
  }
  .wait {
    min-height: 420px;
    display: grid;
    place-items: center;
    color: var(--muted);
  }
  .read {
    font: 11.5px var(--mono);
    color: var(--fg-2);
    margin-right: 8px;
  }
  .big span,
  .big small {
    display: block;
    color: var(--muted);
    font-size: 12px;
  }
  .big b {
    font: 500 28px/1.35 var(--mono);
  }
  dl {
    margin: 10px 0 0;
    display: grid;
    gap: 4px;
  }
  dl div {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  dt {
    color: var(--fg-2);
  }
  dd {
    margin: 0;
    font-family: var(--mono);
  }
  h3 {
    margin: 0 0 6px;
    font-size: 13px;
    font-weight: 600;
  }
  .set h3:not(:first-child) {
    margin-top: 14px;
  }
  .seg {
    display: flex;
    background: var(--input);
    border-radius: var(--r-btn);
    padding: 3px;
    gap: 2px;
    margin-bottom: 6px;
  }
  .seg button {
    flex: 1;
    border: 0;
    background: transparent;
    color: var(--muted);
  }
  .seg button.on {
    background: var(--panel);
    color: var(--fg);
    box-shadow: 0 0 0 1px var(--line-strong);
  }
  .sel,
  .chk {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 0;
    font-size: 12.5px;
    color: var(--fg-2);
  }
  .sel {
    justify-content: space-between;
  }
  .sel select {
    max-width: 190px;
  }
  summary {
    cursor: pointer;
    font-size: 12.5px;
    color: var(--fg-2);
    padding: 6px 0;
  }
  summary:hover {
    color: var(--fg);
  }
  .set details {
    margin-top: 10px;
    border-top: 1px solid var(--line);
  }
  .lim p {
    max-width: 90ch;
    margin: 4px 0 8px;
    color: var(--fg-2);
  }
  .sub {
    margin: 0 0 8px;
    color: var(--muted);
    font-size: 12px;
  }
  .scroll {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th {
    text-align: left;
    font-weight: 500;
    font-size: 12px;
    color: var(--muted);
    padding: 4px 8px;
  }
  td {
    padding: 6px 8px;
    border-top: 1px solid var(--line);
  }
  .num {
    text-align: right;
    font-family: var(--mono);
  }
  th.num {
    font-family: var(--sans);
  }
  tbody tr {
    cursor: pointer;
  }
  tbody tr:hover {
    background: var(--hover);
  }
  tr.now {
    background: var(--hl);
  }
  .pick {
    border: 0;
    background: transparent;
    padding: 0;
  }
  .err {
    color: var(--bad);
  }
</style>
