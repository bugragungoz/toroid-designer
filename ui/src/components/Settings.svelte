<script lang="ts">
  import { app, type ThemeId } from '../lib/state.svelte';
  import { isTauri } from '../lib/api';
  import { exportName, pickFolder, openFolder, NAME_TOKENS } from '../lib/export';

  const themes: [ThemeId, string, string][] = [
    ['bugra', 'Bugra dark', 'Warm black, one green accent. Default.'],
    ['bugra-light', 'Bugra light', 'Warm paper, derived from the dark theme.'],
    ['mono', 'Monochrome', 'The original grey theme.'],
  ];

  const example = $derived.by(() => {
    void app.nameTemplate; void app.turns; void app.stack; void app.coreId; void app.alOverrideOn;
    return exportName('L-I curves', 'svg');
  });

  async function choose() {
    const d = await pickFolder();
    if (d) app.outDir = d;
  }

  let dlg: HTMLDialogElement;
  $effect(() => {
    if (app.settingsOpen && !dlg.open) dlg.showModal();
    if (!app.settingsOpen && dlg.open) dlg.close();
  });
</script>

<dialog bind:this={dlg} onclose={() => (app.settingsOpen = false)} onclick={(e) => { if (e.target === dlg) app.settingsOpen = false; }}>
  <div class="inner">
    <header>
      <h2>Settings</h2>
      <button class="ghost icon" onclick={() => (app.settingsOpen = false)} aria-label="Close">
        <svg viewBox="0 0 24 24" width="16" height="16"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
      </button>
    </header>

    <section>
      <h3>Theme</h3>
      <div class="themes">
        {#each themes as [id, name, desc]}
          <button class="theme" class:on={app.theme === id} onclick={() => (app.theme = id)} aria-pressed={app.theme === id}>
            <span class="sw" data-sw={id}><i></i><i></i><i></i></span>
            <b>{name}</b>
            <span class="d">{desc}</span>
          </button>
        {/each}
      </div>
    </section>

    <section>
      <h3>Output</h3>
      {#if isTauri}
        <div class="folder">
          <input class="path" type="text" placeholder="No folder: ask every time" bind:value={app.outDir} spellcheck="false" />
          <button onclick={choose}>Choose...</button>
          <button class="ghost" disabled={!app.outDir} onclick={() => openFolder(app.outDir)}>Open</button>
          <button class="ghost" disabled={!app.outDir} onclick={() => (app.outDir = '')}>Clear</button>
        </div>
        <label class="chk"><input type="checkbox" bind:checked={app.quickExport} disabled={!app.outDir} />
          One-click export: SVG, PNG and CSV buttons save straight into this folder</label>
        <p class="muted">Existing files are never overwritten; a number is added instead (name-2.svg). Without one-click export the save dialog opens in this folder.</p>
      {:else}
        <p class="muted">In the browser, exports go to the download folder.</p>
      {/if}
      <label class="name">File name
        <input type="text" bind:value={app.nameTemplate} spellcheck="false" placeholder="&#123;design&#125;_&#123;chart&#125;_&#123;date&#125;" />
      </label>
      <p class="muted tokens">
        {#each NAME_TOKENS as t}<button class="tok" onclick={() => (app.nameTemplate = (app.nameTemplate + (app.nameTemplate ? '_' : '') + t))}>{t}</button>{/each}
      </p>
      <p class="muted">Example: <code>{example}</code></p>
    </section>

    <section>
      <h3>Chart export</h3>
      <div class="grid">
        <label>Theme of exported charts
          <select bind:value={app.exportLook}>
            <option value="report">Report: white background, print colours</option>
            <option value="screen">Same as the app theme</option>
            <option value="bugra">Bugra dark</option>
            <option value="bugra-light">Bugra light</option>
            <option value="mono">Monochrome</option>
          </select>
        </label>
        <label>PNG scale
          <select bind:value={app.pngScale}>
            <option value={1}>1×</option><option value={2}>2×</option><option value={3}>3× (print)</option><option value={4}>4×</option>
          </select>
        </label>
        <label>Width (px)<input type="number" min="300" max="4000" bind:value={app.exportW} /></label>
        <label>Height (px)<input type="number" min="200" max="4000" bind:value={app.exportH} /></label>
        <label class="chk"><input type="checkbox" bind:checked={app.exportTitle} /> Put the chart title in the image</label>
      </div>
      <p class="muted">SVG keeps text as text, so fonts and sizes stay editable in a report. PNG at 3× gives about 300 dpi for a 10 cm wide figure.</p>
    </section>

    <section>
      <h3>Inputs</h3>
      <p class="muted">Inputs are kept between sessions on this computer.</p>
      <button onclick={() => app.resetInputs()}>Reset all inputs</button>
    </section>
  </div>
</dialog>

<style>
  dialog {
    border: 1px solid var(--line-strong);
    border-radius: var(--r-box);
    background: var(--panel);
    color: var(--fg);
    padding: 0;
    width: min(640px, 92vw);
    max-height: 90vh;
    overflow: auto;
    box-shadow: var(--shadow-float);
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  .inner {
    padding: 22px 26px 24px;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 600;
  }
  h3 {
    margin: 0 0 10px;
    font-size: 13px;
    font-weight: 600;
  }
  section {
    border-top: 1px solid var(--line);
    padding-top: 16px;
    margin-top: 16px;
  }
  .icon {
    padding: 6px;
    display: inline-flex;
  }
  .themes {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
  }
  .theme {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    border-radius: var(--r-field);
    padding: 10px 12px;
    background: var(--bg);
    text-align: left;
  }
  .theme.on {
    border-color: var(--accent-ink);
    box-shadow: 0 0 0 1px var(--accent-ink);
  }
  .theme b {
    font-weight: 600;
    font-size: 12.5px;
  }
  .d {
    font-size: 11.5px;
    color: var(--muted);
    font-weight: 400;
  }
  .sw {
    display: flex;
    gap: 3px;
    margin-bottom: 4px;
  }
  .sw i {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    border: 1px solid var(--line-strong);
  }
  [data-sw='bugra'] i:nth-child(1) { background: #131110; }
  [data-sw='bugra'] i:nth-child(2) { background: #f4f1ec; }
  [data-sw='bugra'] i:nth-child(3) { background: #3ddc84; }
  [data-sw='bugra-light'] i:nth-child(1) { background: #f6f3ee; }
  [data-sw='bugra-light'] i:nth-child(2) { background: #131110; }
  [data-sw='bugra-light'] i:nth-child(3) { background: #086b37; }
  [data-sw='mono'] i:nth-child(1) { background: #0d0e10; }
  [data-sw='mono'] i:nth-child(2) { background: #e6e6e6; }
  [data-sw='mono'] i:nth-child(3) { background: #80858c; }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px 14px;
  }
  .grid label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--fg-2);
  }
  .grid label.chk {
    flex-direction: row;
    align-items: center;
    gap: 8px;
    grid-column: 1 / -1;
  }
  p {
    font-size: 12px;
    margin: 10px 0 0;
  }
  .folder {
    display: flex;
    gap: 6px;
    margin-bottom: 10px;
  }
  .path {
    flex: 1;
    min-width: 0;
    font-family: var(--mono);
    font-size: 12px;
  }
  label.chk {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--fg-2);
  }
  label.name {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--fg-2);
    margin-top: 14px;
  }
  label.name input {
    font-family: var(--mono);
    font-size: 12px;
  }
  .tokens {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    margin-top: 6px;
  }
  .tok {
    font-family: var(--mono);
    font-size: 11px;
    padding: 2px 8px;
  }
  code {
    font-family: var(--mono);
    font-size: 11.5px;
    color: var(--fg);
    word-break: break-all;
  }
</style>
