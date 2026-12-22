<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { app, useCall, SECTIONS, type Tab } from './lib/state.svelte';
  import { isTauri } from './lib/api';
  import { toast } from './lib/notify.svelte';
  import { live, verdict } from './lib/live.svelte';
  import { initProjectFiles, newProject, openProject, saveProject, saveProjectAs, setWindowTitle, windowTitle } from './lib/project';
  import { exportReport } from './lib/report';
  import type { LossSummary, WindingLayout } from './lib/types';
  import Sidebar from './components/Sidebar.svelte';
  import Settings from './components/Settings.svelte';
  import FileMenu from './components/FileMenu.svelte';
  import About from './components/About.svelte';
  import Shortcuts from './components/Shortcuts.svelte';
  import OverviewView from './views/OverviewView.svelte';
  import FieldView from './views/FieldView.svelte';
  import PointView from './views/PointView.svelte';
  import SweepView from './views/SweepView.svelte';
  import CompareView from './views/CompareView.svelte';
  import MapView from './views/MapView.svelte';
  import LossView from './views/LossView.svelte';
  import FinderView from './views/FinderView.svelte';
  import LibraryView from './views/LibraryView.svelte';
  import DataView from './views/DataView.svelte';

  let ready = $state(false);

  // Every tab keeps its own scroll position.
  let mainEl = $state<HTMLElement | null>(null);
  const scrollPos = new Map<string, number>();
  let shownTab = app.tab;
  $effect(() => {
    const t = app.tab;
    if (!mainEl || t === shownTab) return;
    shownTab = t;
    const y = scrollPos.get(t) ?? 0;
    void tick().then(() => requestAnimationFrame(() => mainEl?.scrollTo({ top: y })));
  });
  let error = $state('');

  // Main sections: each one opens on the page last used in it.
  const lastTab = new Map<number, Tab>();
  const section = $derived(Math.max(0, SECTIONS.findIndex((s) => s.tabs.some(([t]) => t === app.tab))));
  $effect(() => {
    lastTab.set(section, app.tab);
  });
  function openSection(i: number) {
    if (i !== section) app.tab = lastTab.get(i) ?? SECTIONS[i].tabs[0][0];
  }

  onMount(async () => {
    try {
      await app.init();
      ready = true;
    } catch (e) {
      error = String((e as Error)?.message ?? e);
      return;
    }
    initProjectFiles().catch((e) => console.error(e));
  });

  $effect(() => {
    document.documentElement.dataset.theme = app.theme;
    // Desktop: the native title bar follows the theme.
    if (isTauri) {
      const theme = app.theme;
      void import('@tauri-apps/api/core').then(({ invoke }) => invoke('set_title_bar_theme', { theme })).catch(() => {});
    }
  });

  // Persist the project and the preferences between sessions.
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    if (!ready) return;
    JSON.stringify(app.snapshot());
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => app.save(), 300);
  });

  // Undo history: one entry per pause in editing.
  let histTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    if (!ready) return;
    void app.projectJson;
    clearTimeout(histTimer);
    histTimer = setTimeout(() => app.record(), 400);
  });

  $effect(() => {
    if (!ready) return;
    void setWindowTitle(windowTitle());
  });

  // Live results of the working design, shared through `live`.
  const lossQ = useCall<LossSummary>(
    () => (ready && app.design ? { cmd: 'losses', args: { design: app.design, converter: app.conv, opts: app.opts, op: app.op } } : null),
    60,
  );
  const layoutQ = useCall<WindingLayout>(() => (ready && app.design ? { cmd: 'winding_layout', args: { design: app.design } } : null));
  $effect(() => {
    live.losses = lossQ.data;
    live.error = lossQ.error;
    live.busy = lossQ.busy;
  });
  $effect(() => {
    live.layout = layoutQ.data;
  });

  const topo = $derived(app.conv.topology === 'fsbb' ? 'FSBB' : app.conv.topology === 'buck' ? 'Buck' : 'Boost');
  const v = $derived(verdict());

  /** Keys typed into a text field keep their native meaning (text undo, select all, ...). */
  function isTextTarget(t: EventTarget | null): boolean {
    const el = t as HTMLElement | null;
    if (!el || !el.tagName) return false;
    if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
    return el.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button'].includes((el as HTMLInputElement).type);
  }

  function onKey(e: KeyboardEvent) {
    if (!ready) return;
    // Like native apps: no accelerators behind a modal dialog (Settings, About, Shortcuts).
    if (document.querySelector(':modal')) return;
    if (e.key === 'F1') {
      e.preventDefault();
      app.shortcutsOpen = true;
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey) return;
    const k = e.key.toLowerCase();
    // A held-down command key runs its command once (no second dialog, no second report file);
    // undo and redo repeat as in a text field.
    if (e.repeat && ['s', 'o', 'n', 'e', ','].includes(k)) {
      e.preventDefault();
      return;
    }
    if (k === 's') {
      e.preventDefault();
      void (e.shiftKey ? saveProjectAs() : saveProject());
    } else if (k === 'o') {
      e.preventDefault();
      void openProject();
    } else if (k === 'n') {
      e.preventDefault();
      void newProject();
    } else if (k === 'e') {
      e.preventDefault();
      void exportReport();
    } else if (k === ',') {
      e.preventDefault();
      app.settingsOpen = true;
    } else if (k === 'z' && !e.shiftKey && !isTextTarget(e.target)) {
      e.preventDefault();
      app.undo();
    } else if ((k === 'y' || (k === 'z' && e.shiftKey)) && !isTextTarget(e.target)) {
      e.preventDefault();
      app.redo();
    } else if (/^[1-9]$/.test(e.key) && !e.shiftKey) {
      const i = Number(e.key) - 1;
      if (i < SECTIONS.length) {
        e.preventDefault();
        openSection(i);
      }
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="app">
  <header class="top">
    <div class="brand" title={app.filePath ?? 'Project not saved to a file yet'}>
      <span class="logo" aria-hidden="true">
        <svg viewBox="8 6 48 52" width="22" height="22"><circle cx="32" cy="30" r="14" fill="none" stroke="currentColor" stroke-opacity="0.9" stroke-width="8" /><path d="M27.4 36.9L21.0 46.3M24.4 33.3L13.9 37.9M23.8 28.7L12.5 27.0M25.8 24.5L17.2 17.0M29.7 22.0L26.5 11.1M34.3 22.0L37.5 11.1M38.2 24.5L46.8 17.0M40.2 28.7L51.5 27.0M39.6 33.3L50.1 37.9M36.6 36.9L43.0 46.3M21.0 46.3V55M43.0 46.3V55" fill="none" stroke="var(--accent)" stroke-width="2.6" stroke-linecap="round" /></svg>
      </span>
      <b class="name">Toroid Designer</b>
      <span class="proj">{app.projectName}{#if app.dirty}<span class="dot" title="Unsaved changes"> •</span>{/if}</span>
    </div>
    <FileMenu />
    <span class="hist">
      <button class="ghost icon" onclick={() => app.undo()} disabled={!app.canUndo} aria-label="Undo" title="Undo (Ctrl+Z)">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
      </button>
      <button class="ghost icon" onclick={() => app.redo()} disabled={!app.canRedo} aria-label="Redo" title="Redo (Ctrl+Y)">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14l5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></svg>
      </button>
    </span>
    <nav>
      {#each SECTIONS as s, i (s.label)}
        <button class:on={section === i} aria-current={section === i ? 'page' : undefined} onclick={() => openSection(i)} title="{s.label} (Ctrl+{i + 1})">{s.label}</button>
      {/each}
    </nav>
    <span class="ctx">
      <span class="chip topo">{topo}</span>
      <span class="chip accent part">{app.stack > 1 ? app.stack + '× ' : ''}{app.coreId} · N {app.turns}</span>
      {#if live.error}
        <!-- The last summary belongs to an earlier input: no pass / fail claim for this one. -->
        <button class="chip verdict bad" onclick={() => (app.tab = 'overview')} title={live.error}>No result for these inputs</button>
      {:else if v}
        <button
          class="chip verdict"
          class:ok={v.failed === 0}
          class:bad={v.failed > 0}
          onclick={() => (app.tab = 'loss')}
          title={v.failed ? `Failing: ${v.failing.join(', ')}` : 'All acceptance checks pass. Open the loss and limit table.'}
        >
          {v.failed === 0 ? `${v.total} of ${v.total} checks pass` : `${v.failed} of ${v.total} checks fail`}
        </button>
      {/if}
    </span>
    <button class="ghost icon" onclick={() => (app.settingsOpen = true)} aria-label="Settings" title="Settings (Ctrl+,)">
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
      <main bind:this={mainEl} onscroll={() => mainEl && scrollPos.set(app.tab, mainEl.scrollTop)}>
        {#if SECTIONS[section].tabs.length > 1}
          <div class="subnav" role="group" aria-label={SECTIONS[section].label}>
            {#each SECTIONS[section].tabs as [id, label] (id)}
              <button class:on={app.tab === id} aria-current={app.tab === id ? 'page' : undefined} onclick={() => (app.tab = id)}>{label}</button>
            {/each}
          </div>
        {/if}
        {#if app.tab === 'overview'}<OverviewView />
        {:else if app.tab === 'field'}<FieldView />
        {:else if app.tab === 'point'}<PointView />
        {:else if app.tab === 'sweep'}<SweepView />
        {:else if app.tab === 'compare'}<CompareView />
        {:else if app.tab === 'map'}<MapView />
        {:else if app.tab === 'loss'}<LossView />
        {:else if app.tab === 'finder'}<FinderView />
        {:else if app.tab === 'library'}<LibraryView />
        {:else}<DataView />{/if}
      </main>
    </div>
  {/if}

  <footer>
    <span class="muted foot">
      <span class="path" title={app.filePath ?? ''}>{app.filePath ?? 'Not saved to a file'}</span>
      <span>· Engine: {isTauri ? 'native' : 'WebAssembly'}</span>
    </span>
    {#if toast.text}<span class:err={toast.error} class="toast">{toast.text}</span>{/if}
  </footer>
</div>

<Settings />
<About />
<Shortcuts />

<style>
  .subnav {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 18px;
    margin: -6px 0 14px;
    border-bottom: 1px solid var(--line);
  }
  .subnav button {
    background: transparent;
    border: 0;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    padding: 7px 0;
    color: var(--muted);
  }
  .subnav button:hover {
    color: var(--fg);
  }
  .subnav button.on {
    color: var(--fg);
    border-bottom-color: var(--accent);
  }
  .brand {
    min-width: 0;
  }
  .proj {
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
    font-size: 12.5px;
    padding-left: 10px;
    border-left: 1px solid var(--line);
  }
  .dot {
    color: var(--accent-ink);
  }
  .hist {
    display: inline-flex;
    gap: 2px;
  }
  .ctx {
    display: flex;
    gap: 6px;
    white-space: nowrap;
  }
  .verdict {
    cursor: pointer;
    background: var(--input);
  }
  .verdict:hover {
    border-color: var(--line-strong);
  }
  .verdict.ok {
    color: var(--ok);
  }
  .verdict.bad {
    color: var(--bad);
    border-color: color-mix(in srgb, var(--bad) 45%, transparent);
  }
  .icon {
    padding: 6px;
    display: inline-flex;
    color: var(--muted);
  }
  .icon:hover:not(:disabled) {
    color: var(--fg);
  }
  .foot {
    display: flex;
    gap: 6px;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
  }
  .path {
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 46ch;
    font-family: var(--mono);
    font-size: 11px;
  }
  @media (max-width: 1720px) {
    .name,
    .topo {
      display: none;
    }
    .proj {
      border-left: 0;
      padding-left: 0;
    }
  }
  @media (max-width: 1480px) {
    .part {
      display: none;
    }
    .proj {
      max-width: 140px;
    }
  }
</style>
