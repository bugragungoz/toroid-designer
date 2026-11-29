<script lang="ts">
  import { onMount } from 'svelte';
  import { app, type Tab } from './lib/state.svelte';
  import { isTauri } from './lib/api';
  import { toast } from './lib/notify.svelte';
  import Sidebar from './components/Sidebar.svelte';
  import Settings from './components/Settings.svelte';
  import PointView from './views/PointView.svelte';
  import SweepView from './views/SweepView.svelte';
  import CompareView from './views/CompareView.svelte';
  import MapView from './views/MapView.svelte';
  import LossView from './views/LossView.svelte';
  import FinderView from './views/FinderView.svelte';
  import DataView from './views/DataView.svelte';

  let ready = $state(false);
  let error = $state('');

  onMount(async () => {
    try {
      await app.init();
      ready = true;
    } catch (e) {
      error = String((e as Error)?.message ?? e);
    }
  });

  $effect(() => {
    document.documentElement.dataset.theme = app.theme;
  });

  // Persist inputs (per-viewer convenience).
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    if (!ready) return;
    JSON.stringify(app.snapshot());
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => app.save(), 300);
  });

  const tabs: [Tab, string][] = [
    ['point', 'Operating point'],
    ['sweep', 'Turns sweep'],
    ['compare', 'Compare'],
    ['map', 'Vin–Vout map'],
    ['loss', 'Losses'],
    ['finder', 'Core finder'],
    ['data', 'Data'],
  ];

  const topo = $derived(app.conv.topology === 'fsbb' ? 'FSBB' : app.conv.topology === 'buck' ? 'Buck' : 'Boost');
</script>

<div class="app">
  <header class="top">
    <div class="brand">
      <span class="logo" aria-hidden="true">
        <svg viewBox="8 6 48 52" width="22" height="22"><circle cx="32" cy="30" r="14" fill="none" stroke="currentColor" stroke-opacity="0.9" stroke-width="8" /><path d="M27.4 36.9L21.0 46.3M24.4 33.3L13.9 37.9M23.8 28.7L12.5 27.0M25.8 24.5L17.2 17.0M29.7 22.0L26.5 11.1M34.3 22.0L37.5 11.1M38.2 24.5L46.8 17.0M40.2 28.7L51.5 27.0M39.6 33.3L50.1 37.9M36.6 36.9L43.0 46.3M21.0 46.3V55M43.0 46.3V55" fill="none" stroke="var(--accent)" stroke-width="2.6" stroke-linecap="round" /></svg>
      </span>
      <b>Toroid Designer</b>
    </div>
    <nav>
      {#each tabs as [id, label]}
        <button class:on={app.tab === id} onclick={() => (app.tab = id)}>{label}</button>
      {/each}
    </nav>
    <span class="ctx">
      <span class="chip">{topo}</span>
      <span class="chip accent">{app.stack > 1 ? app.stack + '× ' : ''}{app.coreId} · N {app.turns}</span>
    </span>
    <button class="ghost icon" onclick={() => (app.settingsOpen = true)} aria-label="Settings" title="Settings">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
    </button>
  </header>

  {#if error}
    <main class="center"><p class="err">Error: the engine failed to load. {error}</p></main>
  {:else if !ready}
    <main class="center"><p class="muted">Loading engine…</p></main>
  {:else}
    <div class="body">
      <Sidebar />
      <main>
        {#if app.tab === 'point'}<PointView />
        {:else if app.tab === 'sweep'}<SweepView />
        {:else if app.tab === 'compare'}<CompareView />
        {:else if app.tab === 'map'}<MapView />
        {:else if app.tab === 'loss'}<LossView />
        {:else if app.tab === 'finder'}<FinderView />
        {:else}<DataView />{/if}
      </main>
    </div>
  {/if}

  <footer>
    <span class="muted">Datasheet models at operating points, not a time-domain simulation. Engine: {isTauri ? 'native' : 'WebAssembly'}.</span>
    {#if toast.text}<span class:err={toast.error} class="toast">{toast.text}</span>{/if}
  </footer>
</div>

<Settings />

<style>
  .ctx {
    display: flex;
    gap: 6px;
    white-space: nowrap;
  }
  .icon {
    padding: 6px;
    display: inline-flex;
    color: var(--muted);
  }
  .icon:hover {
    color: var(--fg);
  }
</style>
