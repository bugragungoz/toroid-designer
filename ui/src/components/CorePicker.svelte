<script lang="ts">
  import { app } from '../lib/state.svelte';
  import type { CoreShape } from '../lib/types';
  import { fx } from '../lib/format';
  import { materialOrder, partOrder, sizeOf } from './CoreSearch.svelte';

  let {
    value,
    onchange,
    compact = false,
  }: { value: string; onchange: (id: string) => void; compact?: boolean } = $props();

  const cores = $derived(app.lib?.cores ?? []);
  const current = $derived(cores.find((c) => c.id === value));
  const material = $derived(current?.material ?? app.lib?.materials[0]?.id ?? '26');
  const materialName = $derived(app.lib?.materials.find((m) => m.id === material)?.name ?? '');

  const parts = $derived(cores.filter((c) => c.material === material).sort(partOrder));
  const mats = $derived((app.lib?.materials ?? []).slice().sort(materialOrder));
  /** Materials with at least one part; a material of a user data file may have none. */
  const withParts = $derived(new Set(cores.map((c) => c.material)));

  /** Switches the material: the same shape if the material has it, else the nearest size. */
  function pickMaterial(mid: string) {
    const shape = current?.shape;
    const same = cores.find((c) => c.material === mid && c.shape === shape);
    if (same) return onchange(same.id);
    const n = (current && sizeOf(current)) || 90;
    const dist = (c: CoreShape) => Math.abs(Math.log((sizeOf(c) || 1) / n));
    const cands = cores.filter((c) => c.material === mid).sort((a, b) => dist(a) - dist(b) || partOrder(a, b));
    if (cands[0]) onchange(cands[0].id);
  }

  function label(c: CoreShape) {
    return `${c.id}  ·  ${fx(c.od_mm, 1)}×${fx(c.id_mm, 1)}×${fx(c.ht_mm, 1)} mm  ·  AL ${c.al_nh}`;
  }
</script>

<div class="picker" class:compact>
  <select
    value={material}
    onchange={(e) => pickMaterial((e.currentTarget as HTMLSelectElement).value)}
    aria-label="Material"
    title={materialName ? `Material: ${materialName}` : 'Material'}
  >
    {#each mats as m}<option value={m.id} disabled={!withParts.has(m.id)}>-{m.id} · µ{m.mu_i}</option>{/each}
  </select>
  <select
    {value}
    onchange={(e) => onchange((e.currentTarget as HTMLSelectElement).value)}
    aria-label="Core part"
    title={current ? `${current.id}: OD ${fx(current.od_mm, 2)} × ID ${fx(current.id_mm, 2)} × HT ${fx(current.ht_mm, 2)} mm, AL ${current.al_nh} nH/N²` : 'Core part'}
  >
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
