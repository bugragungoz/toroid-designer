<script module lang="ts">
  import type { CoreShape, Material } from '../lib/types';
  import { coreFinish } from '../lib/draw/core';

  /** Search keys of one part, lower case: 'T50-8B/90' -> id 't50-8b/90', bare '50-8b/90',
   *  size 50, segments ['50', '8b', '90'], material '8'. */
  interface Keys {
    idl: string;
    bare: string;
    size: number | null;
    segs: string[];
    mat: string;
    mu: number | null;
    mname: string;
    extra: string;
  }

  function keysOf(c: CoreShape, m: Material | undefined): Keys {
    const idl = String(c.id ?? '').toLowerCase();
    const bare = idl.replace(/^t/, '');
    // Colour code or finish ('Yellow/White', 'Parylene C coated'), vendor and shape.
    const finish = m ? coreFinish(c, m).label : '';
    return {
      idl,
      bare,
      size: sizeOf(c),
      segs: bare.split(/[-/\s]+/).filter(Boolean),
      mat: String(c.material ?? '').toLowerCase(),
      mu: typeof m?.mu_i === 'number' && Number.isFinite(m.mu_i) ? m.mu_i : null,
      mname: String(m?.name ?? '').toLowerCase().replace(/µ/g, 'u'),
      extra: `${m?.color_code ?? ''} ${finish} ${m?.vendor ?? ''} ${c.shape ?? ''}`.toLowerCase(),
    };
  }

  /** Toroid size number from the shape or the part id ('T90', 'T90-26' -> 90). */
  export function sizeOf(c: CoreShape): number | null {
    for (const v of [c?.shape, c?.id]) {
      const m = /^T\s*(\d+)/i.exec(String(v ?? '').trim());
      if (m) return Number(m[1]);
    }
    return null;
  }

  function matNum(id: string): number {
    const v = parseFloat(String(id ?? '').replace(/^-/, ''));
    return Number.isFinite(v) ? v : Infinity;
  }

  /** Natural order of parts: size, shape suffix, material number, id (T14A ... T650). */
  export function partOrder(a: CoreShape, b: CoreShape): number {
    const sa = sizeOf(a) ?? Infinity;
    const sb = sizeOf(b) ?? Infinity;
    if (sa !== sb) return sa < sb ? -1 : 1;
    const sh = String(a.shape ?? '').localeCompare(String(b.shape ?? ''));
    if (sh) return sh;
    const ma = matNum(a.material);
    const mb = matNum(b.material);
    if (ma !== mb) return ma < mb ? -1 : 1;
    return String(a.id).localeCompare(String(b.id));
  }

  /** Natural order of materials: by number ('2' < '8' < '26'), then by id. */
  export function materialOrder(a: Material, b: Material): number {
    const na = matNum(a.id);
    const nb = matNum(b.id);
    if (na !== nb) return na < nb ? -1 : 1;
    return String(a.id).localeCompare(String(b.id));
  }

  /** Words of a query. A pasted design name ('2xT90-26 N=26') reduces to its part id; 'µ 75',
   *  'mu 75' and 'µ75' become 'u75' (initial permeability). */
  export function queryTokens(q: string): string[] {
    return String(q ?? '')
      .toLowerCase()
      .replace(/^\s*\d+\s*[x×]\s*(?=t?\d)/, '')
      .replace(/\bn\s*=\s*\d+\b/g, ' ')
      .replace(/µ/g, 'u')
      .replace(/(^|\s)(?:mu|u)\s+(?=\d)/g, '$1u')
      .split(/[\s,;]+/)
      .filter(Boolean);
  }

  /** Match quality of one word against a part (lower is better), -1 for no match. */
  function tokenScore(t: string, k: Keys): number {
    if (t === k.idl || t === k.bare) return 0;
    const tn = t.replace(/^-/, '');
    if (/^t?\d+$/.test(t) && k.size !== null && Number(t.replace(/^t/, '')) === k.size) return 1;
    if (tn && tn === k.mat) return 1;
    // Initial permeability: 'u75', 'mu75' (µ is folded to u).
    const mu = /^(?:mu|u)(\d+(?:\.\d+)?)$/.exec(t);
    if (mu && k.mu !== null && Number(mu[1]) === k.mu) return 2;
    if (k.idl.startsWith(t) || k.bare.startsWith(t)) return 2;
    if (tn && k.segs.some((s, i) => (t.startsWith('-') ? i > 0 : true) && s.startsWith(tn))) return 2;
    if (k.idl.includes(t)) return 3;
    if (k.mname.includes(t)) return 3;
    if (k.extra.includes(t)) return 4;
    return -1;
  }

  /** Score of a part for the query words (sum over the words), null when a word does not match.
   *  Words match the part id ('T90', '90', '90-26', '8/90'), the material id ('-26'), the material
   *  name ('mix 52', '75u') and, weaker, the colour code and the vendor ('yellow'). */
  export function scoreCore(tokens: string[], c: CoreShape, m: Material | undefined): number | null {
    if (!tokens.length) return 0;
    const k = keysOf(c, m);
    let total = 0;
    for (const t of tokens) {
      const s = tokenScore(t, k);
      if (s < 0) return null;
      total += s;
    }
    return total;
  }

  export interface CoreHit {
    core: CoreShape;
    material: Material | null;
    score: number;
  }

  /** Type-ahead search: the best `limit` parts for the query and the number of all matches.
   *  Ties go to parts close in size to `near`, then to its material, then to the natural order. */
  export function searchCores(
    cores: CoreShape[],
    materials: Material[],
    query: string,
    o: { limit?: number; near?: CoreShape | null } = {},
  ): { hits: CoreHit[]; total: number } {
    const tokens = queryTokens(query);
    if (!tokens.length) return { hits: [], total: 0 };
    const byId = new Map(materials.map((m) => [m.id, m]));
    const near = o.near ?? null;
    const s0 = near ? sizeOf(near) : null;
    const dist = (c: CoreShape) => {
      const s = sizeOf(c);
      return s && s0 ? Math.abs(Math.log(s / s0)) : Infinity;
    };
    const all: (CoreHit & { d: number })[] = [];
    for (const c of cores) {
      const m = byId.get(c.material);
      const score = scoreCore(tokens, c, m);
      if (score !== null) all.push({ core: c, material: m ?? null, score, d: dist(c) });
    }
    all.sort(
      (a, b) =>
        a.score - b.score ||
        a.d - b.d ||
        Number(near ? b.core.material === near.material : 0) - Number(near ? a.core.material === near.material : 0) ||
        partOrder(a.core, b.core),
    );
    const limit = Math.max(1, Math.round(o.limit ?? 12));
    return { hits: all.slice(0, limit).map(({ core, material, score }) => ({ core, material, score })), total: all.length };
  }
</script>

<script lang="ts">
  // Type-ahead core search for the sidebar: part ids and material names, arrow keys move,
  // Enter picks, Escape closes (a second Escape clears the text).
  import { app } from '../lib/state.svelte';
  import { fx } from '../lib/format';

  let {
    onpick,
    current = '',
    limit = 12,
    placeholder = 'Search parts: T90, 90-26, mix 52',
  }: {
    /** Called with the part id the user picked. */
    onpick: (id: string) => void;
    /** Part in use, marked in the list. */
    current?: string;
    limit?: number;
    placeholder?: string;
  } = $props();

  const uid = $props.id();
  let q = $state('');
  let open = $state(false);
  let active = $state(0);
  let input = $state<HTMLInputElement>();
  let listEl = $state<HTMLUListElement>();

  const found = $derived(
    q.trim() && app.lib ? searchCores(app.lib.cores, app.lib.materials, q, { limit, near: app.core }) : { hits: [], total: 0 },
  );
  const hits = $derived(found.hits);
  const shown = $derived(open && q.trim() !== '');

  function finishOf(h: CoreHit) {
    return h.material ? coreFinish(h.core, h.material) : null;
  }

  function pick(i: number) {
    const h = hits[i];
    if (!h) return;
    q = '';
    open = false;
    active = 0;
    onpick(h.core.id);
  }

  function move(to: number) {
    if (!hits.length) return;
    active = (to + hits.length) % hits.length;
    // Keep the active option visible in the list.
    queueMicrotask(() => listEl?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' }));
  }

  function onKey(e: KeyboardEvent) {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (!shown) open = true;
        else move(active + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (!shown) open = true;
        else move(active - 1);
        break;
      case 'Home':
      case 'End':
        if (!shown || !hits.length || e.shiftKey) return;
        e.preventDefault();
        move(e.key === 'Home' ? 0 : hits.length - 1);
        break;
      case 'Enter':
        if (shown && hits.length) {
          e.preventDefault();
          pick(active);
        }
        break;
      case 'Escape':
        if (shown) {
          e.preventDefault();
          e.stopPropagation();
          open = false;
        } else if (q) {
          e.preventDefault();
          e.stopPropagation();
          q = '';
        }
        break;
      case 'Tab':
        open = false;
        break;
    }
  }

  function optionTitle(h: CoreHit): string {
    const c = h.core;
    const parts = [
      c.id,
      h.material?.name ?? `Material ${c.material}`,
      `OD ${fx(c.od_mm, 2)} × ID ${fx(c.id_mm, 2)} × HT ${fx(c.ht_mm, 2)} mm`,
      `AL ${fx(c.al_nh, 1)} nH/N²`,
    ];
    return parts.join(' · ');
  }
</script>

<div class="search">
  <svg class="glass" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
    <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8" />
    <path d="M16 16l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
  </svg>
  <input
    bind:this={input}
    bind:value={q}
    type="text"
    role="combobox"
    aria-label="Search core parts"
    aria-autocomplete="list"
    aria-expanded={shown}
    aria-controls="{uid}-list"
    aria-activedescendant={shown && hits.length ? `${uid}-o${active}` : undefined}
    autocomplete="off"
    spellcheck="false"
    {placeholder}
    oninput={() => {
      open = true;
      active = 0;
    }}
    onfocus={() => (open = true)}
    onblur={() => (open = false)}
    onkeydown={onKey}
  />
  {#if q}
    <button
      class="clear"
      type="button"
      aria-label="Clear the search"
      title="Clear the search"
      onmousedown={(e) => e.preventDefault()}
      onclick={() => {
        q = '';
        input?.focus();
      }}
    >
      <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></svg>
    </button>
  {/if}

  {#if shown}
    <div class="pop">
      {#if hits.length}
        <div class="phead" aria-hidden="true">
          <span>{found.total > hits.length ? `${hits.length} of ${found.total} parts` : found.total === 1 ? '1 part' : `${found.total} parts`}</span>
          <span class="num">OD mm</span>
          <span class="num">AL nH/N²</span>
        </div>
      {/if}
      <ul id="{uid}-list" role="listbox" aria-label="Matching core parts" bind:this={listEl}>
        {#each hits as h, i (h.core.id)}
          {@const f = finishOf(h)}
          <li
            id="{uid}-o{i}"
            data-i={i}
            role="option"
            tabindex="-1"
            aria-selected={i === active}
            class:active={i === active}
            title={optionTitle(h)}
            onmousedown={(e) => {
              e.preventDefault();
              pick(i);
            }}
            onmousemove={() => (active = i)}
          >
            <span class="sw" class:plain={!f} style:--b={f?.body} style:--f={f?.face} aria-hidden="true"></span>
            <span class="id">{h.core.id}</span>
            <span class="cur">{h.core.id === current ? 'in use' : ''}</span>
            <span class="num">{fx(h.core.od_mm, 2)}</span>
            <span class="num">{fx(h.core.al_nh, 1)}</span>
          </li>
        {/each}
      </ul>
      {#if !hits.length}<p class="none">No part matches “{q.trim()}”.</p>{/if}
    </div>
  {/if}
</div>

<style>
  .search {
    position: relative;
    margin: 2px 0 8px;
  }
  .glass {
    position: absolute;
    left: 10px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--muted);
    pointer-events: none;
  }
  input {
    width: 100%;
    padding: 6px 30px 6px 30px;
  }
  input::placeholder {
    color: var(--muted);
    opacity: 0.85;
  }
  .clear {
    position: absolute;
    right: 5px;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    padding: 4px;
    border: 0;
    background: transparent;
    color: var(--muted);
  }
  .clear:hover {
    color: var(--fg);
    background: var(--hover);
  }
  .pop {
    position: absolute;
    z-index: 30;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    background: var(--panel);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-box);
    box-shadow: var(--shadow-float);
    padding: 4px;
  }
  .phead,
  li {
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr) auto 52px 62px;
    align-items: center;
    column-gap: 6px;
  }
  .phead {
    grid-template-columns: minmax(0, 1fr) 52px 62px;
    padding: 4px 8px 5px;
    font-size: 10.5px;
    color: var(--muted);
    border-bottom: 1px solid var(--line);
    margin-bottom: 3px;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 340px;
    overflow-y: auto;
  }
  li {
    padding: 4px 8px;
    border-radius: var(--r-row);
    cursor: pointer;
    font-size: 12.5px;
  }
  li.active {
    background: var(--hover);
    box-shadow: inset 2px 0 0 var(--accent-ink);
  }
  .sw {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    border: 1px solid var(--line-strong);
    background: linear-gradient(135deg, var(--b) 0 55%, var(--f) 55% 100%);
  }
  .sw.plain {
    background: var(--input);
  }
  .id {
    font: 500 12.5px var(--mono);
    color: var(--fg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cur {
    font-size: 10.5px;
    color: var(--accent-ink);
    white-space: nowrap;
  }
  .num {
    font: 11.5px var(--mono);
    color: var(--fg-2);
    text-align: right;
  }
  .phead .num {
    font: 10.5px var(--sans);
    color: var(--muted);
  }
  .none {
    margin: 0;
    padding: 8px 10px;
    font-size: 12px;
    color: var(--muted);
  }
</style>
