<script lang="ts">
  // Menu bar of the header (File, Help), modelled on a desktop menu bar.
  // Mouse: pressing a title opens its menu; while a menu is open, hovering the other title
  // switches to it; a click, or press-drag-release, on an item chooses it; a click outside,
  // leaving the window or resizing it closes the menu.
  // Keyboard: Alt+F / Alt+H open a menu from anywhere; F10 moves to the menu bar (again: back),
  // and holding Alt shows the access keys. Alt on its own does not move to the menu bar: in
  // WebView2 the window can take it as a system-menu key, and keys pressed with Alt that never
  // reach the page (Alt+Print Screen) would leave the focus on the menu bar. Arrow keys
  // move (left / right switch menus, right opens Open recent), Home / End jump, Enter or Space
  // chooses, the underlined letter chooses, Escape steps back one level, Tab leaves.
  // After a choice, focus returns to where it was before the menu bar was entered.
  // The drop-downs are popovers (top layer), so the header's stacking context, charts and
  // sticky table headers never cover them.
  import { tick } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { app } from '../lib/state.svelte';
  import { isTauri } from '../lib/api';
  import { notify } from '../lib/notify.svelte';
  import { openUrl } from '../lib/export';
  import { newProject, openProject, saveProject, saveProjectAs } from '../lib/project';
  import { exportReport } from '../lib/report';
  import { checkForUpdates, newIssueUrl, REPO_URL } from '../lib/update';
  import { KEYS, ariaKeys } from './Shortcuts.svelte';

  type MenuId = 'file' | 'help';
  /** `u`: index of the underlined letter (mnemonic) in `label`. */
  interface Cmd {
    kind: 'cmd';
    label: string;
    u: number;
    keys?: string;
    /** Opens a page in the browser. */
    ext?: boolean;
    disabled?: boolean;
    run: () => unknown;
  }
  interface Sub {
    kind: 'sub';
    label: string;
    u: number;
    disabled?: boolean;
  }
  interface Sep {
    kind: 'sep';
  }
  type Entry = Cmd | Sub | Sep;
  interface Menu {
    id: MenuId;
    label: string;
    entries: Entry[];
  }
  type RecentEntry =
    | { kind: 'file'; path: string; name: string; dir: string }
    | { kind: 'none' }
    | { kind: 'sep' }
    | { kind: 'clear'; disabled: boolean };

  const ORDER: MenuId[] = ['file', 'help'];
  const SEP: Sep = { kind: 'sep' };

  /** Project actions wait for the engine and the library (start-up, or a failed load). */
  const ready = $derived(app.lib !== null);

  const menus = $derived.by((): Menu[] => [
    {
      id: 'file',
      label: 'File',
      entries: [
        { kind: 'cmd', label: 'New project', u: 0, keys: KEYS.newProject, disabled: !ready, run: () => newProject() },
        { kind: 'cmd', label: 'Open…', u: 0, keys: KEYS.open, disabled: !ready, run: () => openProject() },
        // Browser build: no file paths, so no recent list.
        ...(isTauri ? [{ kind: 'sub', label: 'Open recent', u: 5, disabled: !ready } satisfies Sub] : []),
        SEP,
        { kind: 'cmd', label: 'Save', u: 0, keys: KEYS.save, disabled: !ready, run: () => saveProject() },
        { kind: 'cmd', label: 'Save as…', u: 5, keys: KEYS.saveAs, disabled: !ready, run: () => saveProjectAs() },
        SEP,
        { kind: 'cmd', label: 'Export design report…', u: 0, keys: KEYS.report, disabled: !ready, run: () => exportReport() },
        SEP,
        { kind: 'cmd', label: 'Settings…', u: 2, keys: KEYS.settings, run: () => (app.settingsOpen = true) },
      ],
    },
    {
      id: 'help',
      label: 'Help',
      entries: [
        { kind: 'cmd', label: 'Keyboard shortcuts', u: 0, keys: KEYS.shortcuts, run: () => (app.shortcutsOpen = true) },
        SEP,
        { kind: 'cmd', label: 'Check for updates…', u: 0, run: () => checkForUpdates(true) },
        SEP,
        { kind: 'cmd', label: 'Project on GitHub', u: 0, ext: true, run: () => openUrl(REPO_URL) },
        { kind: 'cmd', label: 'Report an issue', u: 0, ext: true, run: () => openUrl(newIssueUrl()) },
        SEP,
        { kind: 'cmd', label: 'About Toroid Designer', u: 0, run: () => (app.aboutOpen = true) },
      ],
    },
  ]);

  function baseName(path: string): string {
    return path.split(/[\\/]/).pop() || path;
  }

  /** Last two folders of the path, e.g. '…\Documents\inductors'. */
  function folderHint(path: string): string {
    const sep = path.includes('\\') ? '\\' : '/';
    const dirs = path.split(/[\\/]/).filter(Boolean).slice(0, -1);
    return dirs.length > 2 ? `…${sep}${dirs.slice(-2).join(sep)}` : dirs.join(sep);
  }

  const recentEntries = $derived.by((): RecentEntry[] => {
    const files: RecentEntry[] = app.recent.map((path) => ({ kind: 'file', path, name: baseName(path), dir: folderHint(path) }));
    return [...(files.length ? files : [{ kind: 'none' } as const]), SEP, { kind: 'clear', disabled: !files.length }];
  });

  let open = $state<MenuId | null>(null);
  /** Highlighted entry of the open menu, -1 for none. */
  let active = $state(-1);
  let subOpen = $state(false);
  /** Highlighted entry of Open recent; -1 while the keyboard is in the parent menu. */
  let subActive = $state(-1);
  /** Keyboard cues: underline the mnemonics while the menus are used from the keyboard. */
  let cues = $state(false);
  /** Alt is held down: the menu titles show their access keys, as in a native menu bar. */
  let altHeld = $state(false);
  /** Title in the tab order (roving tab index). */
  let roving = $state<MenuId>('file');

  let root: HTMLDivElement;
  const titleEls: Partial<Record<MenuId, HTMLButtonElement>> = {};
  let panelEl = $state<HTMLDivElement | null>(null);
  let subEl = $state<HTMLDivElement | null>(null);
  /** Focus before the menu bar was entered; it gets the focus back after a choice. */
  let restoreTo: HTMLElement | null = null;
  /** A press on a title opened the menu and the button is still down (press-drag-release). */
  let pressed = false;
  let subTimer: ReturnType<typeof setTimeout> | undefined;
  /** Last pointer position, and where the pointer rested when the keyboard took over: a menu
   *  that opens under a resting cursor must not take the highlight away from the keyboard. */
  let pointerAt = { x: NaN, y: NaN };
  let still: { x: number; y: number } | null = null;

  const menu = $derived(menus.find((m) => m.id === open) ?? null);

  $effect(() => () => clearTimeout(subTimer));

  function navTop(m: Menu): number[] {
    return m.entries.flatMap((e, i) => (e.kind === 'sep' ? [] : [i]));
  }

  function navSub(): number[] {
    return recentEntries.flatMap((e, i) => (e.kind === 'sep' ? [] : [i]));
  }

  /** Next index in `nav` after `cur` in direction `dir`, wrapping around. */
  function step(nav: number[], cur: number, dir: 1 | -1): number {
    if (!nav.length) return -1;
    const p = nav.indexOf(cur);
    if (p < 0) return dir > 0 ? nav[0] : nav[nav.length - 1];
    return nav[(p + dir + nav.length) % nav.length];
  }

  /** Moves the focus to the highlighted entry (or the title when none is highlighted). */
  async function syncFocus() {
    await tick();
    if (!open) return;
    const el =
      subOpen && subActive >= 0
        ? subEl?.querySelector<HTMLElement>(`[data-j="${subActive}"]`)
        : active >= 0
          ? panelEl?.querySelector<HTMLElement>(`[data-i="${active}"]`)
          : titleEls[open];
    el?.focus({ preventScroll: true });
  }

  /** `focus` false: the caller leaves the focus to the browser (a press focuses the title). */
  function openMenu(id: MenuId, highlight: 'none' | 'first' | 'last', keyboard: boolean, focus = true) {
    const m = menus.find((x) => x.id === id);
    if (!m) return;
    clearTimeout(subTimer);
    const nav = navTop(m);
    open = id;
    roving = id;
    subOpen = false;
    subActive = -1;
    cues = keyboard;
    still = keyboard ? { ...pointerAt } : null;
    active = highlight === 'first' ? (nav[0] ?? -1) : highlight === 'last' ? (nav[nav.length - 1] ?? -1) : -1;
    if (focus) void syncFocus();
  }

  /** Closes every menu; the focus stays where it is. */
  function closeAll() {
    clearTimeout(subTimer);
    open = null;
    active = -1;
    subOpen = false;
    subActive = -1;
    cues = false;
    pressed = false;
  }

  /** Escape in a menu: close it and keep its title focused (menu bar mode). */
  function backToBar() {
    const id = open;
    const keep = cues;
    closeAll();
    cues = keep;
    if (id) titleEls[id]?.focus({ preventScroll: true });
  }

  /** Leaves the menu bar and gives the focus back. */
  function leave() {
    const to = restoreTo;
    restoreTo = null;
    closeAll();
    if (to && to.isConnected && !root.contains(to)) to.focus({ preventScroll: true });
    else if (document.activeElement instanceof HTMLElement && root.contains(document.activeElement)) document.activeElement.blur();
  }

  function errorText(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
  }

  /** Closes the menus, then runs the action; errors end up in the footer. */
  function run(what: string, fn: () => unknown) {
    leave();
    void Promise.resolve()
      .then(fn)
      .catch((e) => notify(`${what} failed: ${errorText(e)}`, true));
  }

  function choose(e: Entry | undefined) {
    if (!e || e.kind === 'sep' || e.disabled) return;
    if (e.kind === 'sub') openSub(false);
    else run(e.label.replace(/…$/, ''), e.run);
  }

  function chooseRecent(j: number) {
    const r = recentEntries[j];
    if (r?.kind === 'file') run(`Open ${r.name}`, () => openProject(r.path));
    else if (r?.kind === 'clear' && !r.disabled)
      run('Clear recent', () => {
        app.recent = [];
        notify('Recent projects cleared');
      });
  }

  function openSub(highlightFirst: boolean) {
    const m = menu;
    if (!m) return;
    const i = m.entries.findIndex((e) => e.kind === 'sub');
    const e = m.entries[i];
    if (!e || e.kind !== 'sub' || e.disabled) return;
    clearTimeout(subTimer);
    active = i;
    subOpen = true;
    subActive = highlightFirst ? (navSub()[0] ?? -1) : -1;
    void syncFocus();
  }

  function closeSub(focusParent: boolean) {
    clearTimeout(subTimer);
    subOpen = false;
    subActive = -1;
    if (focusParent) void syncFocus();
  }

  function setActive(i: number) {
    clearTimeout(subTimer);
    active = i;
    subOpen = false;
    subActive = -1;
    void syncFocus();
  }

  function setSub(j: number) {
    subActive = j;
    void syncFocus();
  }

  function switchMenu(dir: 1 | -1) {
    if (!open) return;
    const i = ORDER.indexOf(open);
    openMenu(ORDER[(i + dir + ORDER.length) % ORDER.length], 'first', cues);
  }

  function mnemonic(e: Entry): string {
    return e.kind === 'sep' ? '' : (e.label[e.u] ?? '').toLowerCase();
  }

  // ---- pointer -------------------------------------------------------------------------

  /** False for the enter / move events a resting cursor gets when a menu appears under it. */
  function moved(e: PointerEvent): boolean {
    if (still && Math.abs(e.clientX - still.x) < 1 && Math.abs(e.clientY - still.y) < 1) return false;
    still = null;
    return true;
  }

  function onTitleDown(e: PointerEvent, id: MenuId) {
    if (e.button !== 0) return;
    if (open === id) {
      // A second press on the open title ends the menu session: the focus goes back to where
      // it was, once the press itself has focused the title.
      closeAll();
      setTimeout(() => {
        if (!open) leave();
      }, 0);
      return;
    }
    pressed = true;
    rememberFocus(document.activeElement);
    // The press focuses the title itself (no focus ring for a mouse); browsers that do not
    // focus buttons on a press get it here, so the arrow keys work after a click too.
    openMenu(id, 'none', false, false);
    setTimeout(() => {
      if (open === id && !root.contains(document.activeElement)) titleEls[id]?.focus({ preventScroll: true });
    }, 0);
  }

  /** Clicks from the keyboard or assistive technology (pointer presses are handled above). */
  function onTitleClick(e: MouseEvent, id: MenuId) {
    if (e.detail !== 0) return;
    if (open === id) backToBar();
    else openMenu(id, 'first', true);
  }

  function onTitleEnter(ev: PointerEvent, id: MenuId) {
    if (!moved(ev)) return;
    if (open && open !== id) openMenu(id, 'none', false);
  }

  function hoverItem(ev: PointerEvent, i: number) {
    if (!moved(ev) || active === i) return;
    const e = menu?.entries[i];
    if (!e) return;
    clearTimeout(subTimer);
    active = i;
    if (e.kind === 'sub') {
      if (!subOpen && !e.disabled) subTimer = setTimeout(() => openSub(false), 160);
    } else if (subOpen) {
      // Grace time for a diagonal move from Open recent into its flyout.
      subTimer = setTimeout(() => closeSub(false), 320);
    }
    if (!subOpen) void syncFocus();
  }

  function enterSub() {
    clearTimeout(subTimer);
    const i = menu?.entries.findIndex((e) => e.kind === 'sub') ?? -1;
    if (i >= 0) active = i;
  }

  function hoverRecent(ev: PointerEvent, j: number) {
    if (!moved(ev) || subActive === j) return;
    subActive = j;
    void syncFocus();
  }

  function leavePanel(ev: PointerEvent) {
    if (!moved(ev)) return;
    clearTimeout(subTimer);
    if (subOpen) enterSub();
    else active = -1;
  }

  function leaveSub(ev: PointerEvent) {
    if (moved(ev)) subActive = -1;
  }

  function releaseOn(i: number) {
    if (!pressed) return;
    pressed = false;
    choose(menu?.entries[i]);
  }

  function releaseOnRecent(j: number) {
    if (!pressed) return;
    pressed = false;
    chooseRecent(j);
  }

  // ---- keyboard ------------------------------------------------------------------------

  function onKey(e: KeyboardEvent) {
    if (open) still = { ...pointerAt };
    if (e.altKey || e.ctrlKey || e.metaKey) {
      // Application shortcuts (Ctrl+S, ...) keep working; they end the menu session first.
      if ((e.ctrlKey || e.metaKey) && open && !['Control', 'Meta', 'Shift', 'Alt'].includes(e.key)) leave();
      return;
    }
    if (!open) barKey(e);
    else if (subOpen && subActive >= 0) subKey(e);
    else menuKey(e);
  }

  /** Space would also click the focused button on key up. */
  function onKeyUp(e: KeyboardEvent) {
    if (e.key === ' ') e.preventDefault();
  }

  /** Menus closed, focus on a title. */
  function barKey(e: KeyboardEvent) {
    const id = (e.target as HTMLElement | null)?.dataset?.menu as MenuId | undefined;
    if (!id) return;
    const i = ORDER.indexOf(id);
    const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowLeft' || k === 'Home' || k === 'End') {
      const n = k === 'Home' ? 0 : k === 'End' ? ORDER.length - 1 : (i + (k === 'ArrowRight' ? 1 : -1) + ORDER.length) % ORDER.length;
      roving = ORDER[n];
      titleEls[roving]?.focus();
    } else if (k === 'ArrowDown' || k === 'Enter' || k === ' ') openMenu(id, 'first', true);
    else if (k === 'ArrowUp') openMenu(id, 'last', true);
    else if (k === 'Escape') leave();
    else {
      const m = k.length === 1 ? menus.find((x) => x.label[0].toLowerCase() === k.toLowerCase()) : undefined;
      if (!m) return;
      openMenu(m.id, 'first', true);
    }
    e.preventDefault();
  }

  /** A menu is open and the keyboard is in it. */
  function menuKey(e: KeyboardEvent) {
    const m = menu;
    if (!m) return;
    const nav = navTop(m);
    const cur = m.entries[active];
    switch (e.key) {
      case 'ArrowDown':
        setActive(step(nav, active, 1));
        break;
      case 'ArrowUp':
        setActive(step(nav, active, -1));
        break;
      case 'Home':
      case 'PageUp':
        setActive(nav[0] ?? -1);
        break;
      case 'End':
      case 'PageDown':
        setActive(nav[nav.length - 1] ?? -1);
        break;
      case 'ArrowRight':
        if (cur?.kind === 'sub' && !cur.disabled) openSub(true);
        else switchMenu(1);
        break;
      case 'ArrowLeft':
        switchMenu(-1);
        break;
      case 'Enter':
      case ' ':
        if (cur?.kind === 'sub') openSub(true);
        else choose(cur);
        break;
      case 'Escape':
        backToBar();
        break;
      case 'Tab':
        // The browser moves the focus on from the title.
        backToBar();
        return;
      default: {
        const k = e.key.length === 1 ? e.key.toLowerCase() : '';
        const i = k ? m.entries.findIndex((x) => mnemonic(x) === k) : -1;
        if (i < 0) return;
        const x = m.entries[i];
        if (x.kind === 'sub') openSub(true);
        else {
          setActive(i);
          choose(x);
        }
      }
    }
    e.preventDefault();
  }

  /** Open recent has the keyboard. */
  function subKey(e: KeyboardEvent) {
    const nav = navSub();
    switch (e.key) {
      case 'ArrowDown':
        setSub(step(nav, subActive, 1));
        break;
      case 'ArrowUp':
        setSub(step(nav, subActive, -1));
        break;
      case 'Home':
      case 'PageUp':
        setSub(nav[0] ?? -1);
        break;
      case 'End':
      case 'PageDown':
        setSub(nav[nav.length - 1] ?? -1);
        break;
      case 'ArrowLeft':
      case 'Escape':
        closeSub(true);
        break;
      case 'ArrowRight':
        switchMenu(1);
        break;
      case 'Enter':
      case ' ':
        chooseRecent(subActive);
        break;
      case 'Tab':
        backToBar();
        return;
      default: {
        const k = e.key.toLowerCase();
        const j = /^[1-9]$/.test(k) ? Number(k) - 1 : k === 'c' ? recentEntries.findIndex((r) => r.kind === 'clear') : -1;
        const r = recentEntries[j];
        if (!r || (r.kind !== 'file' && r.kind !== 'clear')) return;
        setSub(j);
        chooseRecent(j);
      }
    }
    e.preventDefault();
  }

  function modalOpen(): boolean {
    try {
      return document.querySelector(':modal') !== null;
    } catch {
      return document.querySelector('dialog[open]') !== null;
    }
  }

  /** F10: into the menu bar (first title focused, access keys shown), or out of it when the
   *  menu bar is already in use. */
  function toggleBar() {
    if (open || root.contains(document.activeElement)) {
      leave();
      return;
    }
    rememberFocus(document.activeElement);
    roving = 'file';
    cues = true;
    titleEls.file?.focus({ preventScroll: true });
  }

  /** Alt+F, Alt+H and F10, from anywhere outside a dialog. */
  function onWindowKey(e: KeyboardEvent) {
    if (e.key === 'Alt') {
      // AltGr (Ctrl+Alt) and Shift+Alt (keyboard layout switch) do not count.
      if (!e.repeat) altHeld = !e.ctrlKey && !e.metaKey && !e.shiftKey && !modalOpen();
      return;
    }
    if (!e.altKey) altHeld = false;
    if (e.defaultPrevented || e.repeat || modalOpen()) return;
    if (e.key === 'F10' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      e.preventDefault();
      toggleBar();
      return;
    }
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const key = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : '';
    const m = key ? menus.find((x) => x.label[0].toLowerCase() === key) : undefined;
    if (!m) return;
    e.preventDefault();
    if (open === m.id) leave();
    else {
      rememberFocus(document.activeElement);
      openMenu(m.id, 'first', true);
    }
  }

  function onWindowKeyUp(e: KeyboardEvent) {
    if (e.key === 'Alt') altHeld = false;
  }

  function onWindowPointerDown(e: PointerEvent) {
    pointerAt = { x: e.clientX, y: e.clientY };
    if (open && !root.contains(e.target as Node | null)) closeAll();
  }

  /** The window lost the focus (Alt+Tab, a native dialog, another program). */
  function onWindowBlur() {
    altHeld = false;
    closeAll();
  }

  // ---- focus ---------------------------------------------------------------------------

  /** Remembers where the focus was when the menu bar is entered (Tab, click, Alt+F, F10). */
  function rememberFocus(el: EventTarget | Element | null) {
    if (el instanceof HTMLElement && el !== document.body && !root.contains(el)) restoreTo = el;
  }

  function onFocusIn(e: FocusEvent) {
    // A null source means a focused item went away with its menu: the session goes on.
    rememberFocus(e.relatedTarget);
  }

  function onFocusOut(e: FocusEvent) {
    const to = e.relatedTarget;
    if (to instanceof Node && root.contains(to)) return;
    // Either the focus leaves the menu bar, or a focused item went away with its menu (switching
    // menus, closing Open recent) and the menu bar moves the focus itself: decide once it settled.
    setTimeout(() => {
      if (root.contains(document.activeElement)) return;
      closeAll();
      restoreTo = null;
    }, 0);
  }

  // ---- placement -----------------------------------------------------------------------

  /** Shows a drop-down in the top layer under its title, kept inside the window. */
  function place(id: MenuId): Attachment<HTMLElement> {
    return (node) => {
      try {
        node.showPopover();
      } catch {
        /* no popover support: the panel stays a fixed element under the header */
      }
      const t = titleEls[id];
      if (t) {
        const r = t.getBoundingClientRect();
        const left = Math.max(6, Math.min(r.left, window.innerWidth - node.offsetWidth - 6));
        node.style.left = `${Math.round(left)}px`;
        node.style.top = `${Math.round(r.bottom + 5)}px`;
      }
      return () => {
        try {
          if (node.matches(':popover-open')) node.hidePopover();
        } catch {
          /* already gone */
        }
      };
    };
  }

  /** Opens the flyout to the left when there is no room on the right, and keeps it on screen. */
  const placeSub: Attachment<HTMLElement> = (node) => {
    const r = node.getBoundingClientRect();
    if (r.right > window.innerWidth - 6) {
      node.style.left = 'auto';
      node.style.right = 'calc(100% + 4px)';
    }
    if (r.bottom > window.innerHeight - 6) node.style.top = `${Math.round(window.innerHeight - 6 - r.bottom - 6)}px`;
  };
</script>

<svelte:window
  onkeydown={onWindowKey}
  onkeyup={onWindowKeyUp}
  onpointerdowncapture={onWindowPointerDown}
  onpointermovecapture={(e) => (pointerAt = { x: e.clientX, y: e.clientY })}
  onpointerup={() => (pressed = false)}
  onblur={onWindowBlur}
  onresize={() => {
    if (open) closeAll();
  }}
/>

{#snippet text(label: string, u: number, show: boolean)}{#if show && u >= 0 && u < label.length}{label.slice(0, u)}<u>{label[u]}</u>{label.slice(u + 1)}{:else}{label}{/if}{/snippet}

<div
  class="menubar"
  role="menubar"
  aria-label="Application menu"
  tabindex="-1"
  bind:this={root}
  onkeydown={onKey}
  onkeyup={onKeyUp}
  onfocusin={onFocusIn}
  onfocusout={onFocusOut}
  oncontextmenu={(e) => e.preventDefault()}
>
  {#each menus as m (m.id)}
    <div class="slot" role="none">
      <button
        type="button"
        class="title"
        class:open={open === m.id}
        id="menubar-{m.id}"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open === m.id}
        aria-controls={open === m.id ? `menu-${m.id}` : undefined}
        aria-keyshortcuts={m.id === 'file' ? ariaKeys(KEYS.fileMenu) : ariaKeys(KEYS.helpMenu)}
        tabindex={roving === m.id ? 0 : -1}
        data-menu={m.id}
        bind:this={titleEls[m.id]}
        onpointerdown={(e) => onTitleDown(e, m.id)}
        onpointerenter={(e) => onTitleEnter(e, m.id)}
        onclick={(e) => onTitleClick(e, m.id)}>{@render text(m.label, 0, cues || altHeld)}</button
      >
      {#if open === m.id}
        <div
          class="menu"
          id="menu-{m.id}"
          role="menu"
          aria-labelledby="menubar-{m.id}"
          tabindex="-1"
          popover="manual"
          bind:this={panelEl}
          {@attach place(m.id)}
          onpointerleave={leavePanel}
        >
          {#each m.entries as en, i (i)}
            {#if en.kind === 'sep'}
              <div class="sep" role="separator"></div>
            {:else if en.kind === 'sub'}
              <div class="subwrap" role="none">
                <button
                  type="button"
                  class="item"
                  class:active={active === i}
                  role="menuitem"
                  tabindex="-1"
                  data-i={i}
                  aria-haspopup="menu"
                  aria-expanded={subOpen}
                  aria-controls={subOpen ? 'menu-recent' : undefined}
                  aria-disabled={en.disabled ? 'true' : undefined}
                  onpointerenter={(e) => hoverItem(e, i)}
                  onpointermove={(e) => hoverItem(e, i)}
                  onclick={() => choose(en)}
                  onpointerup={() => releaseOn(i)}
                >
                  <span class="lbl">{@render text(en.label, en.u, cues)}</span>
                  <svg class="chev" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
                </button>
                {#if subOpen}
                  <div
                    class="menu sub"
                    id="menu-recent"
                    role="menu"
                    aria-label="Recent projects"
                    tabindex="-1"
                    bind:this={subEl}
                    {@attach placeSub}
                    onpointerenter={enterSub}
                    onpointerleave={leaveSub}
                  >
                    {#each recentEntries as r, j (j)}
                      {#if r.kind === 'sep'}
                        <div class="sep" role="separator"></div>
                      {:else if r.kind === 'file'}
                        <button
                          type="button"
                          class="item file"
                          class:active={subActive === j}
                          role="menuitem"
                          tabindex="-1"
                          data-j={j}
                          title={r.path}
                          onpointerenter={(e) => hoverRecent(e, j)}
                          onpointermove={(e) => hoverRecent(e, j)}
                          onclick={() => chooseRecent(j)}
                          onpointerup={() => releaseOnRecent(j)}
                        >
                          <span class="num">{@render text(String(j + 1), 0, cues)}</span>
                          <span class="lbl">{r.name}</span>
                          {#if r.dir}<span class="dir">{r.dir}</span>{/if}
                        </button>
                      {:else if r.kind === 'none'}
                        <button
                          type="button"
                          class="item"
                          class:active={subActive === j}
                          role="menuitem"
                          tabindex="-1"
                          data-j={j}
                          aria-disabled="true"
                          onpointerenter={(e) => hoverRecent(e, j)}
                          onpointermove={(e) => hoverRecent(e, j)}
                        >
                          <span class="lbl">No recent projects</span>
                        </button>
                      {:else}
                        <button
                          type="button"
                          class="item"
                          class:active={subActive === j}
                          role="menuitem"
                          tabindex="-1"
                          data-j={j}
                          aria-disabled={r.disabled ? 'true' : undefined}
                          onpointerenter={(e) => hoverRecent(e, j)}
                          onpointermove={(e) => hoverRecent(e, j)}
                          onclick={() => chooseRecent(j)}
                          onpointerup={() => releaseOnRecent(j)}
                        >
                          <span class="lbl">{@render text('Clear recent', 0, cues)}</span>
                        </button>
                      {/if}
                    {/each}
                  </div>
                {/if}
              </div>
            {:else}
              <button
                type="button"
                class="item"
                class:active={active === i}
                role="menuitem"
                tabindex="-1"
                data-i={i}
                aria-disabled={en.disabled ? 'true' : undefined}
                aria-keyshortcuts={en.keys ? ariaKeys(en.keys) : undefined}
                onpointerenter={(e) => hoverItem(e, i)}
                onpointermove={(e) => hoverItem(e, i)}
                onclick={() => choose(en)}
                onpointerup={() => releaseOn(i)}
              >
                <span class="lbl">{@render text(en.label, en.u, cues)}</span>
                {#if en.keys}
                  <kbd class="hint">{en.keys}</kbd>
                {:else if en.ext}
                  <svg class="hint ext" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 3.5h6.5V10M12.5 3.5L4 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
                {/if}
              </button>
            {/if}
          {/each}
        </div>
      {/if}
    </div>
  {/each}
</div>

<style>
  .menubar {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    outline: none;
  }
  .slot {
    display: contents;
  }
  /* Titles look like the tab buttons of the header. */
  .title {
    background: transparent;
    border: 0;
    color: var(--muted);
    padding: 6px 12px;
    border-radius: var(--r-btn);
    font: 500 12.5px var(--sans);
    cursor: default;
  }
  .title:hover {
    color: var(--fg);
    background: var(--hover);
  }
  .title.open {
    color: var(--fg);
    background: var(--input);
  }
  .title:focus-visible {
    color: var(--fg);
    outline-offset: 1px;
    border-radius: var(--r-btn);
  }
  /* Drop-downs: top-layer popovers placed in viewport coordinates. */
  .menu {
    position: fixed;
    inset: auto;
    margin: 0;
    min-width: 250px;
    padding: 5px;
    display: flex;
    flex-direction: column;
    gap: 1px;
    background: var(--panel);
    color: var(--fg);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-box);
    box-shadow: var(--shadow-float);
    overflow: visible;
    outline: none;
    user-select: none;
    animation: menu-in 110ms ease-out;
  }
  .subwrap {
    position: relative;
    display: flex;
    flex-direction: column;
  }
  .menu.sub {
    position: absolute;
    top: -6px;
    left: calc(100% + 4px);
    min-width: 280px;
    max-width: 480px;
    animation-name: sub-in;
  }
  @keyframes menu-in {
    from {
      opacity: 0;
      transform: translateY(-3px);
    }
  }
  @keyframes sub-in {
    from {
      opacity: 0;
      transform: translateX(-3px);
    }
  }
  .item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 30px;
    padding: 4px 10px 4px 12px;
    border: 0;
    border-radius: var(--r-row);
    background: transparent;
    color: var(--fg);
    font: 400 12.5px/1.35 var(--sans);
    text-align: left;
    white-space: nowrap;
    cursor: default;
    transition: none;
  }
  .item:focus-visible {
    outline: none;
  }
  .item.active {
    background: var(--input);
  }
  .item[aria-disabled='true'] {
    color: var(--muted);
  }
  .item[aria-disabled='true'] .hint {
    opacity: 0.55;
  }
  .lbl {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .hint {
    margin-left: 28px;
    flex: none;
    font: 400 11px var(--mono);
    color: var(--muted);
  }
  .item.active .hint {
    color: var(--fg-2);
  }
  .ext,
  .chev {
    margin-left: 28px;
    flex: none;
    color: var(--muted);
  }
  .sep {
    flex: none;
    height: 1px;
    margin: 4px 8px;
    background: var(--line);
  }
  .num {
    flex: none;
    width: 14px;
    font: 400 11px var(--mono);
    color: var(--muted);
  }
  .file .lbl {
    flex: 0 1 auto;
  }
  /* The folder gives way before the file name does. */
  .dir {
    flex: 1 3 auto;
    min-width: 0;
    margin-left: 14px;
    overflow: hidden;
    text-overflow: ellipsis;
    text-align: right;
    font: 400 11px var(--mono);
    color: var(--muted);
  }
  u {
    text-decoration-thickness: 1px;
    text-underline-offset: 2px;
  }
  @media (prefers-reduced-motion: reduce) {
    .menu {
      animation: none;
    }
  }
  /* Windows high-contrast themes: system colours for the panel and the highlighted item. */
  @media (forced-colors: active) {
    .menu {
      border-color: CanvasText;
    }
    .sep {
      background: CanvasText;
    }
    .item[aria-disabled='true'] {
      color: GrayText;
    }
    .title.open,
    .item.active:not([aria-disabled='true']) {
      forced-color-adjust: none;
      background: Highlight;
      color: HighlightText;
    }
    .item.active:not([aria-disabled='true']) :is(.hint, .ext, .chev, .num, .dir) {
      color: HighlightText;
    }
    .item.active[aria-disabled='true'] {
      outline: 1px solid GrayText;
      outline-offset: -1px;
    }
  }
</style>
