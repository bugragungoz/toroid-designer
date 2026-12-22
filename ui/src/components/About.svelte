<script lang="ts">
  import { app } from '../lib/state.svelte';
  import { isTauri } from '../lib/api';
  import { APP_VERSION } from '../lib/project';
  import { openUrl } from '../lib/export';
  import { notify } from '../lib/notify.svelte';
  import { checkForUpdates, versionInfo, ISSUES_URL, LICENSE_URL, RELEASES_URL, REPO_URL, type UpdateResult } from '../lib/update';

  const engine = isTauri ? 'native' : 'WebAssembly';

  const links: { label: string; url: string }[] = [
    { label: 'Source on GitHub', url: REPO_URL },
    { label: 'Releases', url: RELEASES_URL },
    { label: 'Issues', url: ISSUES_URL },
  ];

  const credits: { name: string; role: string; license: string }[] = [
    { name: 'Geist, JetBrains Mono', role: 'fonts', license: 'SIL Open Font License 1.1' },
    { name: 'Apache ECharts', role: 'charts', license: 'Apache License 2.0' },
    { name: 'ZRender', role: 'chart rendering', license: 'BSD 3-Clause License' },
    { name: 'Tauri, Svelte', role: 'application framework', license: 'MIT License' },
  ];

  /** Outcome of the last check started here; cleared each time the dialog opens. */
  let update = $state<UpdateResult | null>(null);
  let checking = $state(false);

  async function check() {
    if (checking) return;
    checking = true;
    update = null;
    try {
      update = await checkForUpdates(true);
    } finally {
      checking = false;
    }
  }

  /** Clipboard API first; the copy command for web views without it. */
  async function copyText(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      // Inside the dialog: everything outside a modal dialog is inert and cannot be selected.
      dlg.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      ta.remove();
      back?.focus({ preventScroll: true });
      return ok;
    }
  }

  async function copyInfo() {
    const text = versionInfo();
    if (await copyText(text)) notify(`Copied: ${text}`);
    else notify('Could not copy to the clipboard', true);
  }

  function close() {
    app.aboutOpen = false;
  }

  /** True for a pointer event on the backdrop (outside the dialog box, not on its scroll bar). */
  function onBackdrop(e: MouseEvent): boolean {
    if (e.target !== dlg) return false;
    const r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  }
  /** A press that starts inside the box (selecting text) and ends on the backdrop does not close. */
  let pressedOutside = false;

  let dlg: HTMLDialogElement;
  let closeBtn: HTMLButtonElement;
  $effect(() => {
    if (app.aboutOpen && !dlg.open) {
      if (!checking) update = null;
      dlg.showModal();
      // The default button, as in a native About box; at small window heights the box scrolls
      // and its top (name, version) stays in view.
      closeBtn.focus({ preventScroll: true });
    }
    if (!app.aboutOpen && dlg.open) dlg.close();
  });
</script>

<dialog
  bind:this={dlg}
  aria-labelledby="about-title"
  aria-describedby="about-tagline"
  aria-modal="true"
  onclose={close}
  onpointerdown={(e) => (pressedOutside = onBackdrop(e))}
  onclick={(e) => {
    if (pressedOutside && onBackdrop(e)) close();
    pressedOutside = false;
  }}
>
  <div class="inner">
    <header>
      <div class="ident">
        <span class="mark" aria-hidden="true">
          <svg viewBox="8 6 48 52" width="34" height="34"><circle cx="32" cy="30" r="14" fill="none" stroke="currentColor" stroke-opacity="0.9" stroke-width="8" /><path d="M27.4 36.9L21.0 46.3M24.4 33.3L13.9 37.9M23.8 28.7L12.5 27.0M25.8 24.5L17.2 17.0M29.7 22.0L26.5 11.1M34.3 22.0L37.5 11.1M38.2 24.5L46.8 17.0M40.2 28.7L51.5 27.0M39.6 33.3L50.1 37.9M36.6 36.9L43.0 46.3M21.0 46.3V55M43.0 46.3V55" fill="none" stroke="var(--accent)" stroke-width="2.6" stroke-linecap="round" /></svg>
        </span>
        <div>
          <h2 id="about-title">Toroid Designer</h2>
          <p class="ver"><span class="mono">Version {APP_VERSION}</span><span class="dot">·</span>Engine: {engine}</p>
        </div>
      </div>
      <button class="ghost icon" onclick={close} aria-label="Close">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
      </button>
    </header>

    <p class="tagline" id="about-tagline">Iron-powder toroid inductor design for DC-DC converters</p>

    <div class="links">
      {#each links as l (l.url)}
        <button class="ghost link" onclick={() => openUrl(l.url)} title={l.url}>
          {l.label}
          <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M6 3.5h6.5V10M12.5 3.5L4 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
      {/each}
      <!-- aria-disabled, not disabled: a disabled button would drop the keyboard focus. -->
      <button
        class="ghost link"
        onclick={check}
        aria-disabled={checking ? 'true' : undefined}
        aria-busy={checking}
        title="Ask GitHub for the latest release"
      >
        Check for updates
      </button>
    </div>
    <p
      class="status"
      class:ok={update?.status === 'current'}
      class:bad={update?.status === 'error'}
      class:new={update?.status === 'available'}
      role="status"
    >
      {#if checking}
        <span class="muted">Checking for updates…</span>
      {:else if update}
        <span>{update.message}.</span>
        {#if update.status === 'available'}
          {@const url = update.url}
          <button class="inline" onclick={() => openUrl(url)} title={url}>Open the download page</button>
        {/if}
      {/if}
    </p>

    <section>
      <h3>License</h3>
      <p>Copyright (c) 2026 Buğra Güngöz</p>
      <p class="muted">
        Released under the <button class="inline" onclick={() => openUrl(LICENSE_URL)} title={LICENSE_URL}>MIT License</button>.
        Provided as is, without warranty of any kind.
      </p>
    </section>

    <section>
      <h3>Data</h3>
      <p class="muted">
        An independent project, not affiliated with, endorsed or sponsored by Micrometals, Inc. or Texas
        Instruments Incorporated. Core and material values are transcribed from public datasheets, each with a
        page reference (Cores, Material data). Results are verified only for the T90-26 core; check them against the
        datasheet and measurements.
      </p>
    </section>

    <section>
      <h3>Credits</h3>
      <table class="credits">
        <tbody>
          {#each credits as c (c.name)}
            <tr><th scope="row">{c.name} <span class="muted">({c.role})</span></th><td>{c.license}</td></tr>
          {/each}
        </tbody>
      </table>
      <p class="notice">This product includes software developed at The Apache Software Foundation (https://www.apache.org/).</p>
    </section>

    <div class="actions">
      <button class="ghost" onclick={copyInfo} title={versionInfo()}>Copy version info</button>
      <button class="primary" bind:this={closeBtn} onclick={close}>Close</button>
    </div>
  </div>
</dialog>

<style>
  dialog {
    border: 1px solid var(--line-strong);
    border-radius: var(--r-box);
    background: var(--panel);
    color: var(--fg);
    padding: 0;
    width: min(560px, 92vw);
    max-height: 90vh;
    overflow: auto;
    box-shadow: var(--shadow-float);
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  dialog::-webkit-scrollbar-thumb {
    border-color: var(--panel);
  }
  .inner {
    padding: 18px 24px 16px;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
  }
  .ident {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 50px;
    height: 50px;
    flex: none;
    border-radius: 12px;
    background: var(--bg);
    border: 1px solid var(--line-strong);
    color: var(--fg);
  }
  h2 {
    margin: 0;
    font-size: 19px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  h3 {
    margin: 0 0 5px;
    font-size: 13px;
    font-weight: 600;
  }
  .ver {
    margin: 2px 0 0;
    font-size: 12px;
    color: var(--muted);
  }
  .mono {
    font-family: var(--mono);
    font-size: 11.5px;
    color: var(--fg-2);
  }
  .dot {
    padding: 0 7px;
  }
  .icon {
    padding: 6px;
    display: inline-flex;
  }
  /* Pill buttons keep their shape inside the focus ring. */
  button:focus-visible {
    border-radius: var(--r-btn);
  }
  .tagline {
    margin: 12px 0 0;
    font-size: 13px;
    color: var(--fg-2);
  }
  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;
  }
  .link {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 11px;
    font-size: 12px;
  }
  .link svg {
    color: var(--muted);
  }
  .link[aria-disabled='true'] {
    opacity: 0.45;
    cursor: default;
  }
  /* Result of "Check for updates"; empty (no height) until a check runs. */
  .status {
    margin: 0;
    font-size: 12px;
    line-height: 1.45;
    color: var(--fg-2);
  }
  .status:not(:empty) {
    margin-top: 8px;
  }
  .status.ok {
    color: var(--ok);
  }
  .status.bad {
    color: var(--bad);
  }
  .status.new {
    color: var(--accent-ink);
  }
  .status .inline {
    margin-left: 4px;
  }
  section {
    border-top: 1px solid var(--line);
    padding-top: 10px;
    margin-top: 12px;
  }
  p {
    margin: 0;
    font-size: 12.5px;
  }
  p + p {
    margin-top: 4px;
  }
  section .muted {
    font-size: 12px;
    line-height: 1.5;
  }
  .inline {
    display: inline;
    padding: 0;
    border: 0;
    border-radius: 3px;
    background: none;
    font: inherit;
    color: var(--accent-ink);
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 2px;
  }
  .inline:hover {
    color: var(--fg);
  }
  .inline:focus-visible {
    border-radius: 3px;
  }
  .credits {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
  }
  .credits th,
  .credits td {
    padding: 2px 0;
    border-bottom: 1px solid var(--line-2);
  }
  .credits tr:last-child th,
  .credits tr:last-child td {
    border-bottom: 0;
  }
  .credits th {
    text-align: left;
    font-weight: 500;
    color: var(--fg-2);
  }
  .credits td {
    text-align: right;
    color: var(--muted);
    white-space: nowrap;
    padding-left: 12px;
  }
  p.notice {
    margin-top: 5px;
    font-size: 11px;
    line-height: 1.45;
    color: var(--muted);
  }
  .actions {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    margin-top: 14px;
    padding-top: 12px;
    border-top: 1px solid var(--line);
  }
</style>
