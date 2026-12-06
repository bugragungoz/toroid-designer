// Update check against the project's GitHub releases. It runs only when the user asks for it
// (Help > Check for updates, or the About dialog); the app never checks on its own. The request
// is a plain GET without cookies, referrer or any data about the user or the project.

import { isTauri } from './api';
import { notify } from './notify.svelte';
import { openUrl } from './export';
import { APP_VERSION } from './project';

/** Project home on GitHub; every page the app opens in the browser lies below it. */
export const REPO_URL = 'https://github.com/bugragungoz/toroid-designer';
export const RELEASES_URL = `${REPO_URL}/releases`;
export const ISSUES_URL = `${REPO_URL}/issues`;
export const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`;

const LATEST_API = 'https://api.github.com/repos/bugragungoz/toroid-designer/releases/latest';
const TIMEOUT_MS = 15_000;

/** Numeric version: '0.2.1' or 'v0.2.1-beta.2' gives { nums: [0, 2, 1], pre: 'beta.2' }. */
export interface Version {
  nums: number[];
  pre: string;
}

/** First version number in a tag or string ('v0.2.1', 'toroid-designer-0.2.1'); null if none. */
export function parseVersion(s: string): Version | null {
  const m = /(\d+(?:\.\d+)*)(?:-([0-9A-Za-z][0-9A-Za-z.-]*))?/.exec(s);
  if (!m) return null;
  return { nums: m[1].split('.').map(Number), pre: m[2] ?? '' };
}

/** '0.2.1', or '0.2.1-beta.2' for a pre-release. */
export function formatVersion(v: Version): string {
  return v.nums.join('.') + (v.pre ? `-${v.pre}` : '');
}

/** Semantic-version order of two pre-release tags ('' is a release, which sorts last). */
function comparePre(a: string, b: string): number {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  const x = a.split('.');
  const y = b.split('.');
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] === y[i]) continue;
    const nx = /^\d+$/.test(x[i]);
    const ny = /^\d+$/.test(y[i]);
    if (nx && ny) return Math.sign(Number(x[i]) - Number(y[i]));
    if (nx !== ny) return nx ? -1 : 1;
    return x[i] < y[i] ? -1 : 1;
  }
  return Math.sign(x.length - y.length);
}

/** Compares numerically, part by part (0.10.0 is newer than 0.9.9; 0.2 equals 0.2.0).
 *  1: a is newer than b, -1: a is older, 0: same version, null: either is not a version. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 | null {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return Math.sign(comparePre(x.pre, y.pre)) as -1 | 0 | 1;
}

/** The latest published release (GitHub leaves out drafts and pre-releases). */
export interface Release {
  /** Tag as published, e.g. 'v0.2.1'. */
  tag: string;
  /** Version from the tag, e.g. '0.2.1'. */
  version: string;
  name: string;
  /** Release page (download page) on github.com. */
  url: string;
  published: string | null;
}

function two(n: number): string {
  return String(n).padStart(2, '0');
}

async function fetchLatest(signal: AbortSignal): Promise<Release> {
  let res: Response;
  try {
    res = await fetch(LATEST_API, {
      method: 'GET',
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal,
    });
  } catch (e) {
    const why = e instanceof Error && e.message ? ` (${e.message})` : '';
    throw new Error(`no connection to GitHub${why}`);
  }
  if (res.status === 404) throw new Error('no release is published on GitHub yet');
  if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    const d = new Date(reset * 1000);
    const when = reset > 0 ? ` after ${two(d.getHours())}:${two(d.getMinutes())}` : ' later';
    throw new Error(`GitHub limits update checks from this network; try again${when}`);
  }
  if (!res.ok) throw new Error(`GitHub answered ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`);
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new Error('GitHub sent an answer that is not JSON');
  }
  const o = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const tag = typeof o.tag_name === 'string' ? o.tag_name : '';
  const v = parseVersion(tag);
  if (!v) throw new Error(`the latest release has no version number in its tag "${tag}"`);
  const html = typeof o.html_url === 'string' ? o.html_url : '';
  return {
    tag,
    version: formatVersion(v),
    name: typeof o.name === 'string' && o.name.trim() ? o.name : tag,
    // Only github.com pages are opened; anything else falls back to the releases page.
    url: html.startsWith('https://github.com/') ? html : `${RELEASES_URL}/latest`,
    published: typeof o.published_at === 'string' ? o.published_at : null,
  };
}

/** Asks GitHub for the latest release. Throws an Error with a readable message. */
export async function latestRelease(timeoutMs = TIMEOUT_MS): Promise<Release> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetchLatest(ctl.signal);
  } catch (e) {
    if (ctl.signal.aborted) throw new Error(`GitHub did not answer within ${Math.round(timeoutMs / 1000)} s`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Outcome of an update check. `message` is the sentence the footer shows for it. */
export type UpdateResult =
  | { status: 'available'; current: string; latest: string; url: string; opened: boolean; message: string }
  | { status: 'current'; current: string; latest: string; message: string }
  | { status: 'error'; current: string; error: string; message: string };

async function askToOpen(message: string): Promise<boolean> {
  if (isTauri) {
    try {
      const { ask } = await import('@tauri-apps/plugin-dialog');
      return await ask(message, { title: 'Update available', kind: 'info', okLabel: 'Open download page', cancelLabel: 'Not now' });
    } catch {
      /* dialog plugin unavailable: fall back to the webview's own dialog */
    }
  }
  return window.confirm(message);
}

let running: Promise<UpdateResult> | null = null;
/** A manual request started or joined the running check: its outcome goes to the footer. */
let report = false;

async function runCheck(): Promise<UpdateResult> {
  const current = APP_VERSION;
  let rel: Release;
  try {
    rel = await latestRelease();
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    const message = `Update check failed: ${error}`;
    if (report) notify(message, true);
    return { status: 'error', current, error, message };
  }
  const order = compareVersions(rel.version, current);
  if (order === 1) {
    const message = `Toroid Designer ${rel.version} is available`;
    notify(message);
    const opened = await askToOpen(`Toroid Designer ${rel.version} is available. Open the download page?`);
    if (opened) await openUrl(rel.url);
    return { status: 'available', current, latest: rel.version, url: rel.url, opened, message };
  }
  const message =
    order === -1
      ? `This version (${current}) is newer than the latest release (${rel.version})`
      : `You have the latest version (${current})`;
  if (report) notify(message);
  return { status: 'current', current, latest: rel.version, message };
}

/** Checks GitHub for a newer release. Newer: asks whether to open the download page. Manual
 *  checks also report "up to date" and errors in the footer; `manual = false` stays silent
 *  unless an update exists. Only call it on a user action: the app never checks by itself.
 *  A second call while a check runs joins it instead of sending another request (a manual
 *  call that joins a silent check still gets its outcome reported). */
export function checkForUpdates(manual = true): Promise<UpdateResult> {
  if (manual && !report) {
    report = true;
    notify('Checking for updates…');
  }
  running ??= runCheck().finally(() => {
    running = null;
    report = false;
  });
  return running;
}

/** One line for bug reports: app version, build, engine and the web view version. */
export function versionInfo(): string {
  const build = isTauri ? 'desktop app, native engine' : 'browser build, WebAssembly engine';
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const wv = /Edg\/([\d.]+)/.exec(ua)?.[1] ?? /Chrome\/([\d.]+)/.exec(ua)?.[1];
  const view = isTauri && wv ? `, WebView2 ${wv}` : '';
  return `Toroid Designer ${APP_VERSION} (${build}${view})`;
}

/** New-issue page with the version line filled in; the user edits it on GitHub before sending. */
export function newIssueUrl(): string {
  return `${ISSUES_URL}/new?body=${encodeURIComponent(`\n\n---\n${versionInfo()}`)}`;
}
