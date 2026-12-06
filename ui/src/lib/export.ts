// Saving exported files.
// Desktop: straight into the output folder (one click) when one is set in Settings,
// otherwise a native save dialog that starts in that folder. Browser: a download.

import { isTauri } from './api';
import { app } from './state.svelte';
import { notify } from './notify.svelte';

function toBase64(bytes: Uint8Array): string {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}

const filters: Record<string, { name: string; extensions: string[] }> = {
  svg: { name: 'SVG image', extensions: ['svg'] },
  png: { name: 'PNG image', extensions: ['png'] },
  csv: { name: 'CSV table', extensions: ['csv'] },
  json: { name: 'JSON', extensions: ['json'] },
  html: { name: 'HTML report', extensions: ['html'] },
};

const mimes: Record<string, string> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  csv: 'text/csv',
  json: 'application/json',
  html: 'text/html',
};

// UTF-8 BOM so spreadsheet programs read CSV units (e.g. "µ") correctly.
const BOM = '﻿';

/** Keeps letters, digits, '.', '-', '_' and 'x'; everything else becomes '-'. */
export function fileSafe(s: string): string {
  return s
    .replace(/µ/g, 'u')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
}

function two(n: number): string {
  return String(n).padStart(2, '0');
}

/** Short tag of the working design, e.g. "2xT90-26_N26". */
export function designTag(): string {
  const stack = app.stack > 1 ? `${app.stack}x` : '';
  const al = app.alOverrideOn ? `_AL${app.alOverride}` : '';
  return `${stack}${app.core?.id ?? app.coreId}_N${app.turns}${al}`;
}

export const NAME_TOKENS = ['{design}', '{chart}', '{tab}', '{date}', '{time}'] as const;

/** File name from the template in Settings, for example "2xT90-26_N26_l-i-curves_2026-11-29.svg". */
export function exportName(what: string, ext: string, d = new Date()): string {
  const tokens: Record<string, string> = {
    design: designTag(),
    chart: what.toLowerCase(),
    tab: app.tab,
    date: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`,
    time: `${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`,
  };
  const tpl = app.nameTemplate.trim() || '{design}_{chart}';
  const base = tpl.replace(/\{(\w+)\}/g, (m, k: string) => tokens[k] ?? m);
  return `${fileSafe(base) || 'export'}.${ext}`;
}

/** True when an export is written without a dialog. */
export function quickExportOn(): boolean {
  return isTauri && app.quickExport && app.outDir.trim() !== '';
}

function joinPath(dir: string, name: string): string {
  const sep = dir.includes('\\') ? '\\' : '/';
  return dir.endsWith('\\') || dir.endsWith('/') ? dir + name : dir + sep + name;
}

/** Saves one export. `what` names the chart or table; the file name comes from the template. */
export async function exportFile(what: string, ext: string, data: string | Uint8Array): Promise<string | null> {
  try {
    return await writeExport(what, ext, data);
  } catch (e) {
    notify(`Export failed: ${e}`, true);
    return null;
  }
}

async function writeExport(what: string, ext: string, data: string | Uint8Array): Promise<string | null> {
  const name = exportName(what, ext);
  const text = typeof data === 'string' ? (ext === 'csv' ? BOM + data : data) : null;
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    const args = text !== null ? { text, data: null } : { text: null, data: toBase64(data as Uint8Array) };
    if (quickExportOn()) {
      return await invoke<string>('save_in_dir', { dir: app.outDir.trim(), name, ...args });
    }
    const { save } = await import('@tauri-apps/plugin-dialog');
    const start = app.outDir.trim() ? joinPath(app.outDir.trim(), name) : name;
    const path = await save({ defaultPath: start, filters: filters[ext] ? [filters[ext]] : [] });
    if (!path) return null;
    await invoke('save_path', { path, ...args });
    return path;
  }
  const blob = new Blob([text !== null ? text : (data as BlobPart)], { type: mimes[ext] ?? 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  return name;
}

/** Folder picker for the output folder (desktop only). */
export async function pickFolder(): Promise<string | null> {
  if (!isTauri) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ directory: true, multiple: false, defaultPath: app.outDir || undefined });
  return typeof r === 'string' ? r : null;
}

/** Opens an exported document (report, image, table) with its default program (desktop only). */
export async function openPath(path: string): Promise<void> {
  if (!isTauri || !path) return;
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    await invoke('open_path', { path });
  } catch (e) {
    notify(`Could not open ${path}: ${e}`, true);
  }
}

/** Opens a GitHub page of the project in the default browser (a new tab in a browser build). */
export async function openUrl(url: string): Promise<void> {
  if (!isTauri) {
    window.open(url, '_blank', 'noopener');
    return;
  }
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    await invoke('open_url', { url });
  } catch (e) {
    notify(`Could not open ${url}: ${e}`, true);
  }
}

export async function openFolder(dir: string): Promise<void> {
  if (!isTauri || !dir) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('open_folder', { dir });
}
