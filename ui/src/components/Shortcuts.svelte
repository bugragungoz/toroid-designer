<script module lang="ts">
  /** Key labels of the application shortcuts (handled by App.svelte `onKey`, the menu keys by
   *  FileMenu). The File and Help menus show the same labels as hints. */
  export const KEYS = {
    newProject: 'Ctrl+N',
    open: 'Ctrl+O',
    save: 'Ctrl+S',
    saveAs: 'Ctrl+Shift+S',
    report: 'Ctrl+E',
    undo: 'Ctrl+Z',
    redo: 'Ctrl+Y',
    redoAlt: 'Ctrl+Shift+Z',
    settings: 'Ctrl+,',
    shortcuts: 'F1',
    fileMenu: 'Alt+F',
    helpMenu: 'Alt+H',
    menuBar: 'F10',
  } as const;

  /** 'Ctrl+Shift+S' -> 'Control+Shift+S', the key names of `aria-keyshortcuts`. */
  export function ariaKeys(keys: string): string {
    return keys.replace(/\bCtrl\b/g, 'Control');
  }
</script>

<script lang="ts">
  import { app, SECTIONS } from '../lib/state.svelte';

  /** One shortcut: `keys` lists alternatives; inside one, '+' joins a chord and ' ' separate keys. */
  interface Row {
    what: string;
    keys: string[];
  }
  interface Group {
    title: string;
    rows: Row[];
    note?: string;
  }

  // Commands on the left, navigation (tabs, menus) on the right.
  const columns: Group[][] = [
    [
      {
        title: 'Project',
        rows: [
          { what: 'New project', keys: [KEYS.newProject] },
          { what: 'Open a project file', keys: [KEYS.open] },
          { what: 'Save', keys: [KEYS.save] },
          { what: 'Save as a new file', keys: [KEYS.saveAs] },
          { what: 'Export the design report', keys: [KEYS.report] },
        ],
      },
      {
        title: 'Edit',
        rows: [
          { what: 'Undo', keys: [KEYS.undo] },
          { what: 'Redo', keys: [KEYS.redo, KEYS.redoAlt] },
        ],
        // App.svelte leaves Ctrl+Z and Ctrl+Y to text fields (isTextTarget).
        note: 'In a text field, these keys undo and redo the typing.',
      },
      {
        title: 'Application',
        rows: [
          { what: 'Settings', keys: [KEYS.settings] },
          { what: 'Keyboard shortcuts', keys: [KEYS.shortcuts] },
          { what: 'Close a dialog', keys: ['Esc'] },
        ],
      },
      {
        // NumField: the arrow keys step the value, Shift for ten steps. Two rows keep the dialog
        // inside the smallest window without a scroll bar.
        title: 'Number fields',
        rows: [
          { what: 'Step the value up or down', keys: ['↑ ↓'] },
          { what: 'Ten steps at a time', keys: ['Shift+↑ Shift+↓'] },
        ],
      },
    ],
    [
      { title: 'Pages', rows: SECTIONS.map((s, i) => ({ what: s.label, keys: [`Ctrl+${i + 1}`] })) },
      {
        title: 'Menus',
        rows: [
          { what: 'Open the File menu', keys: [KEYS.fileMenu] },
          { what: 'Open the Help menu', keys: [KEYS.helpMenu] },
          { what: 'Go to the menu bar', keys: [KEYS.menuBar] },
          { what: 'Move between items and menus', keys: ['↑ ↓ ← →'] },
          { what: 'Choose the highlighted item', keys: ['Enter'] },
          { what: 'Close the menu', keys: ['Esc'] },
        ],
        note: 'In an open menu, the underlined letter or digit chooses its item.',
      },
    ],
  ];

  const ARROWS = ['↑', '↓', '←', '→'];

  /** 'Ctrl+Shift+S' -> [['Ctrl', 'Shift', 'S']]; '↑ ↓' -> [['↑'], ['↓']]. */
  function parts(keys: string): string[][] {
    return keys.split(' ').map((k) => (k.length > 1 && k.includes('+') ? k.split(/\+(?=.)/) : [k]));
  }

  function close() {
    app.shortcutsOpen = false;
  }

  /** True for a pointer event on the backdrop (outside the dialog box, not on its scroll bar). */
  function onBackdrop(e: MouseEvent): boolean {
    if (e.target !== dlg) return false;
    const r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  }
  /** A press that starts inside the box and ends on the backdrop does not close. */
  let pressedOutside = false;

  let dlg: HTMLDialogElement;
  $effect(() => {
    if (app.shortcutsOpen && !dlg.open) dlg.showModal();
    if (!app.shortcutsOpen && dlg.open) dlg.close();
  });
</script>

<dialog
  bind:this={dlg}
  aria-labelledby="shortcuts-title"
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
      <h2 id="shortcuts-title">Keyboard shortcuts</h2>
      <button class="ghost icon" onclick={close} aria-label="Close">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
      </button>
    </header>

    <div class="cols">
      {#each columns as col, c (c)}
        <div class="col">
          {#each col as g (g.title)}
            <section>
              <h3>{g.title}</h3>
              <table>
                <tbody>
                  {#each g.rows as r (r.what)}
                    <tr>
                      <th scope="row">{r.what}</th>
                      <td>
                        {#each r.keys as alt, a (alt)}
                          {#if a > 0}<span class="or">or</span>{/if}
                          <span class="combo">
                            {#each parts(alt) as chord, s (s)}
                              {#if s > 0}<span class="gap"></span>{/if}
                              {#each chord as key, j (j)}{#if j > 0}<span class="plus">+</span>{/if}<kbd class:glyph={ARROWS.includes(key)}>{key}</kbd>{/each}
                            {/each}
                          </span>
                        {/each}
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
              {#if g.note}<p class="note">{g.note}</p>{/if}
            </section>
          {/each}
        </div>
      {/each}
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
    width: min(820px, 94vw);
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
    padding: 18px 26px 16px;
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
    margin: 0 0 6px;
    font-size: 13px;
    font-weight: 600;
  }
  .icon {
    padding: 6px;
    display: inline-flex;
  }
  .icon:focus-visible {
    border-radius: var(--r-btn);
  }
  .cols {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0 36px;
  }
  section {
    border-top: 1px solid var(--line);
    padding-top: 10px;
    margin-top: 12px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    padding: 2px 0;
    border-bottom: 1px solid var(--line-2);
    vertical-align: middle;
  }
  tr:last-child th,
  tr:last-child td {
    border-bottom: 0;
  }
  th {
    text-align: left;
    font-weight: 400;
    font-size: 12.5px;
    color: var(--fg-2);
    padding-right: 12px;
    white-space: nowrap;
  }
  td {
    text-align: right;
  }
  /* A key combination never breaks; alternatives wrap as a whole. */
  .combo {
    display: inline-flex;
    align-items: center;
    white-space: nowrap;
  }
  kbd {
    display: inline-block;
    min-width: 22px;
    padding: 0 6px;
    font: 500 11px/18px var(--mono);
    text-align: center;
    color: var(--fg);
    background: var(--input);
    border: 1px solid var(--line-strong);
    border-bottom-width: 2px;
    border-radius: 6px;
  }
  /* Arrow glyphs are cramped in a monospace cell. */
  kbd.glyph {
    font-family: var(--sans);
    font-size: 12px;
  }
  .plus {
    padding: 0 3px;
    font: 11px var(--mono);
    color: var(--muted);
  }
  .gap {
    width: 4px;
  }
  .or {
    padding: 0 7px;
    font-size: 11.5px;
    color: var(--muted);
  }
  .note {
    margin: 6px 0 0;
    font-size: 11.5px;
    color: var(--muted);
  }
  @media (max-width: 720px) {
    .cols {
      grid-template-columns: 1fr;
    }
  }
</style>
