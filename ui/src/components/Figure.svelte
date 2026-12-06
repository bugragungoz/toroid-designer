<script lang="ts">
  // Frame for an SVG drawing (core preview, schematic) with the same export buttons as Chart.
  import { paletteFor, themeBg, reportPalette, svgToPng, type Palette } from '../lib/chart';
  import type { Drawing } from '../lib/draw/svg';
  import { app } from '../lib/state.svelte';
  import { exportFile, quickExportOn } from '../lib/export';
  import { notify } from '../lib/notify.svelte';
  import type { Snippet } from 'svelte';

  let {
    title,
    draw,
    note = '',
    maxHeight = 0,
    actions,
  }: {
    title: string;
    /** Builds the drawing for a palette (screen theme on screen, export look for files). */
    draw: (p: Palette) => Drawing | null;
    note?: string;
    /** Caps the on-screen height in px (0 = natural aspect ratio at full width). */
    maxHeight?: number;
    /** Extra controls shown left of the export buttons. */
    actions?: Snippet;
  } = $props();

  /** A drawing that fails on an odd input shows the empty state instead of breaking the view. */
  function safeDraw(p: Palette): Drawing | null {
    try {
      return draw(p);
    } catch (e) {
      console.error(`${title}:`, e);
      return null;
    }
  }

  const d = $derived(safeDraw(paletteFor(app.theme)));
  const where = $derived(quickExportOn() ? `Save to ${app.outDir} as` : 'Export');

  function exportPalette(): Palette {
    const look = app.exportLook;
    const t = look === 'screen' ? app.theme : look;
    return t === 'report' ? reportPalette : { ...paletteFor(t), bg: themeBg[t] };
  }

  async function doSvg() {
    const e = safeDraw(exportPalette());
    if (!e) return;
    const path = await exportFile(title, 'svg', e.svg);
    if (path) notify(`Saved ${path}`);
  }

  async function doPng() {
    const p = exportPalette();
    const e = safeDraw(p);
    if (!e) return;
    try {
      const png = await svgToPng(e.svg, e.w, e.h, app.pngScale, p.bg);
      const path = await exportFile(title, 'png', png);
      if (path) notify(`Saved ${path}`);
    } catch (err) {
      notify(`PNG export failed: ${err}`, true);
    }
  }
</script>

<figure class="fig">
  <header>
    <div class="cap">{title}</div>
    <div class="actions">
      {#if actions}{@render actions()}{/if}
      <button class="ghost" onclick={doSvg} disabled={!d} title="{where} SVG, {app.exportLook} style">SVG</button>
      <button class="ghost" onclick={doPng} disabled={!d} title="{where} PNG, {app.pngScale}x">PNG</button>
    </div>
  </header>
  <div class="art" style:max-height={maxHeight ? `${maxHeight}px` : null}>
    {#if d}{@html d.svg}{:else}<p class="muted empty">No drawing for this input.</p>{/if}
  </div>
  {#if note}<p class="note">{note}</p>{/if}
</figure>

<style>
  .fig {
    margin: 0;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--r-box);
    padding: 10px 12px 8px;
    min-width: 0;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 4px;
  }
  .cap {
    font-size: 12px;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .art {
    display: flex;
    justify-content: center;
    min-width: 0;
  }
  .art :global(svg) {
    display: block;
    width: 100%;
    height: auto;
    max-height: inherit;
  }
  .empty {
    padding: 24px 0;
    font-size: 12.5px;
  }
  .note {
    margin: 4px 0 0;
    font-size: 11.5px;
    color: var(--muted);
  }
</style>
