<script lang="ts">
  import { app } from '../lib/state.svelte';
  import type { CoreShape } from '../lib/types';

  let {
    value,
    onchange,
    compact = false,
  }: { value: string; onchange: (id: string) => void; compact?: boolean } = $props();

  const cores = $derived(app.lib?.cores ?? []);
  const current = $derived(cores.find((c) => c.id === value));
  const material = $derived(current?.material ?? '26');

  function shapeKey(s: string): [number, string] {
    const m = /^T(\d+)(.*)$/.exec(s);
    return m ? [parseInt(m[1]), m[2]] : [9999, s];
  }
  function byShape(a: CoreShape, b: CoreShape) {
    const [na, sa] = shapeKey(a.shape);
    const [nb, sb] = shapeKey(b.shape);
    return na - nb || sa.localeCompare(sb);
  }
  const parts = $derived(cores.filter((c) => c.material === material).sort(byShape));
  const mats = $derived(
    (app.lib?.materials ?? []).slice().sort((a, b) => parseInt(a.id) - parseInt(b.id)),
  );

  function pickMaterial(mid: string) {
    const shape = current?.shape;
    const same = cores.find((c) => c.material === mid && c.shape === shape);
    if (same) return onchange(same.id);
    // Nearest size with this material.
    const n = shape ? shapeKey(shape)[0] : 90;
    const cands = cores.filter((c) => c.material === mid).sort((a, b) => Math.abs(shapeKey(a.shape)[0] - n) - Math.abs(shapeKey(b.shape)[0] - n));
    if (cands[0]) onchange(cands[0].id);
  }

  function label(c: CoreShape) {
    return `${c.id}  ·  ${c.od_mm.toFixed(1)}×${c.id_mm.toFixed(1)}×${c.ht_mm.toFixed(1)} mm  ·  AL ${c.al_nh}`;
  }
</script>

<div class="picker" class:compact>
  <select value={material} onchange={(e) => pickMaterial((e.currentTarget as HTMLSelectElement).value)} title="Material">
    {#each mats as m}<option value={m.id}>-{m.id} · µ{m.mu_i}</option>{/each}
  </select>
  <select value={value} onchange={(e) => onchange((e.currentTarget as HTMLSelectElement).value)} title="Core part">
    {#each parts as c}<option value={c.id}>{compact ? c.id : label(c)}</option>{/each}
  </select>
</div>

<style>
  .picker {
    display: grid;
    grid-template-columns: 92px minmax(0, 1fr);
    gap: 6px;
  }
  .picker.compact {
    grid-template-columns: 88px 120px;
  }
  select {
    min-width: 0;
    width: 100%;
  }
</style>
