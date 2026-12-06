// Project files (.toroid): the design inputs, the compare list, the analysis settings and the
// notes as JSON. Desktop: native dialogs and a remembered path (Ctrl+S saves in place).
// Browser: a file picker and a download.

import { isTauri } from './api';
import { app } from './state.svelte';
import { notify } from './notify.svelte';
import { fileSafe } from './export';

export const PROJECT_EXT = 'toroid';
export const PROJECT_FORMAT = 'toroid-designer-project';
export const PROJECT_VERSION = 1;
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';

const FILTERS = [{ name: 'Toroid Designer project', extensions: [PROJECT_EXT, 'json'] }];

/** File contents of the current project. */
export function projectText(): string {
  const file = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    app: APP_VERSION,
    saved: new Date().toISOString(),
    project: app.projectSnapshot(),
  };
  return JSON.stringify(file, null, 2) + '\n';
}

/** Project part of a file; throws with a readable message when it is not a project file. */
export function parseProject(text: string): Record<string, unknown> {
  let f: unknown;
  try {
    f = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    throw new Error('not a JSON file');
  }
  const o = f as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || o.format !== PROJECT_FORMAT || typeof o.project !== 'object' || !o.project || Array.isArray(o.project))
    throw new Error('not a Toroid Designer project');
  if (typeof o.version === 'number' && o.version > PROJECT_VERSION)
    throw new Error(`made by a newer version (file format ${o.version}); update Toroid Designer`);
  return o.project as Record<string, unknown>;
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function stem(path: string): string {
  return baseName(path).replace(/(\.toroid)?(\.json)?$/i, '');
}

function dirOf(path: string | null): string | undefined {
  if (!path) return undefined;
  const i = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
  return i > 0 ? path.slice(0, i) : undefined;
}

function joinPath(dir: string, name: string): string {
  const sep = dir.includes('\\') ? '\\' : '/';
  return dir.endsWith('\\') || dir.endsWith('/') ? dir + name : dir + sep + name;
}

/** Asks before the current project is replaced while it has unsaved changes. */
export async function confirmDiscard(): Promise<boolean> {
  if (!app.dirty) return true;
  const msg = `"${app.projectName}" has unsaved changes. Discard them?`;
  if (isTauri) {
    const { ask } = await import('@tauri-apps/plugin-dialog');
    return ask(msg, { title: 'Unsaved changes', kind: 'warning', okLabel: 'Discard changes', cancelLabel: 'Cancel' });
  }
  return window.confirm(msg);
}

function load(text: string, path: string | null, name: string) {
  const p = parseProject(text);
  // Fields the file lacks (or holds unfit values for) get their defaults, not the values of the
  // project that was open before.
  app.applyProject(JSON.parse(app.initialProject));
  app.applyProject(p, false);
  if (typeof p.projectName !== 'string' || !p.projectName.trim()) app.projectName = stem(name || path || 'Untitled');
  if (typeof p.notes !== 'string') app.notes = '';
  app.filePath = path;
  app.markSaved();
  // A part that is not in the library is replaced after the file's state is marked saved, so the
  // replacement shows as an unsaved change.
  const swapped = app.replaceMissingCore();
  app.resetHistory();
  if (path) app.addRecent(path);
  notify(swapped ? `Opened ${path ?? name}. ${swapped}` : `Opened ${path ?? name}`);
}

/** Starts a new project with the default design (preferences stay). */
export async function newProject() {
  if (!(await confirmDiscard())) return;
  app.applyProject(JSON.parse(app.initialProject));
  app.filePath = null;
  app.markSaved();
  app.resetHistory();
  notify('New project');
}

function pickBrowserFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = `.${PROJECT_EXT},.json,application/json`;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Opens a project: `path` (recent list, file association) or a file chosen in a dialog. */
export async function openProject(path?: string) {
  if (!(await confirmDiscard())) return;
  try {
    if (isTauri) {
      if (!path) {
        const { open } = await import('@tauri-apps/plugin-dialog');
        const r = await open({
          multiple: false,
          directory: false,
          filters: FILTERS,
          defaultPath: dirOf(app.filePath) ?? (app.outDir.trim() || undefined),
        });
        if (typeof r !== 'string') return;
        path = r;
      }
      const { invoke } = await import('@tauri-apps/api/core');
      const text = await invoke<string>('read_text', { path });
      load(text, path, baseName(path));
    } else {
      const f = await pickBrowserFile();
      if (!f) return;
      load(await f.text(), null, f.name);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    notify(`Could not open ${path ? baseName(path) : 'the file'}: ${msg}`, true);
    if (path && /not found|cannot find|os error 2|os error 3/i.test(msg)) app.removeRecent(path);
  }
}

/** Writes the project as it is now. Returns the saved state (for `markSaved`) or null: an edit
 *  made while the file is written stays an unsaved change. */
async function writeTo(path: string): Promise<string | null> {
  const json = app.projectJson;
  const text = projectText();
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    await invoke('save_path', { path, text, data: null });
    return json;
  } catch (e) {
    notify(`Save failed: ${e}`, true);
    return null;
  }
}

/** Saves in place when the project has a path, otherwise asks for one. */
export async function saveProject(): Promise<boolean> {
  const path = app.filePath;
  if (isTauri && path) {
    const json = await writeTo(path);
    if (json === null) return false;
    app.markSaved(json);
    notify(`Saved ${path}`);
    return true;
  }
  return saveProjectAs();
}

/** Saves under a new name. */
export async function saveProjectAs(): Promise<boolean> {
  const name = `${fileSafe(app.projectName) || 'project'}.${PROJECT_EXT}`;
  if (isTauri) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const dir = dirOf(app.filePath) ?? (app.outDir.trim() || undefined);
    const path = await save({ defaultPath: dir ? joinPath(dir, name) : name, filters: FILTERS });
    if (!path) return false;
    if (app.projectName === 'Untitled') app.projectName = stem(path);
    const json = await writeTo(path);
    if (json === null) return false;
    app.filePath = path;
    app.markSaved(json);
    app.addRecent(path);
    notify(`Saved ${path}`);
    return true;
  }
  const blob = new Blob([projectText()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  app.markSaved();
  notify(`Downloaded ${name}`);
  return true;
}

/** Desktop: opens the file the app was started with and files sent by a second launch. */
export async function initProjectFiles(): Promise<void> {
  if (!isTauri) return;
  const { invoke } = await import('@tauri-apps/api/core');
  const { listen } = await import('@tauri-apps/api/event');
  await listen<string>('open-file', (e) => void openProject(e.payload));
  const first = await invoke<string | null>('startup_file');
  if (first) await openProject(first);
}

/** Window title: project name, a dot for unsaved changes, app name. */
export function windowTitle(): string {
  return `${app.projectName}${app.dirty ? ' •' : ''} - Toroid Designer`;
}

export async function setWindowTitle(title: string): Promise<void> {
  if (typeof document !== 'undefined') document.title = title;
  if (!isTauri) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('set_window_title', { title }).catch(() => {});
}
