// Transport to the Rust engine: Tauri IPC on desktop, WebAssembly in a browser.
// No calculation logic lives here.

import type { Library } from './types';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

type Backend = (cmd: string, args: unknown) => Promise<unknown>;
let backend: Promise<Backend> | null = null;

async function tauriBackend(): Promise<Backend> {
  const { invoke } = await import('@tauri-apps/api/core');
  return (cmd, args) => invoke('call', { cmd, args });
}

async function wasmBackend(): Promise<Backend> {
  const url = new URL('toroid_wasm.wasm', document.baseURI).href;
  const bytes = await (await fetch(url)).arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const ex = instance.exports as unknown as {
    memory: WebAssembly.Memory;
    alloc(n: number): number;
    dealloc(p: number, n: number): void;
    call(p: number, n: number): bigint;
  };
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  return async (cmd, args) => {
    const req = enc.encode(JSON.stringify({ cmd, args }));
    const p = ex.alloc(req.length);
    new Uint8Array(ex.memory.buffer, p, req.length).set(req);
    const r = ex.call(p, req.length);
    ex.dealloc(p, req.length);
    const rp = Number(r >> 32n);
    const rn = Number(r & 0xffffffffn);
    const text = dec.decode(new Uint8Array(ex.memory.buffer, rp, rn).slice());
    ex.dealloc(rp, rn);
    const out = JSON.parse(text);
    if ('err' in out) throw new Error(out.err);
    return out.ok;
  };
}

export async function call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!backend) backend = isTauri ? tauriBackend() : wasmBackend();
  const b = await backend;
  return (await b(cmd, args)) as T;
}

export interface LibraryInfo { library: Library; dirs: string[] }

export async function loadLibrary(): Promise<LibraryInfo> {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<LibraryInfo>('load_library');
  }
  return { library: await call<Library>('builtin_library'), dirs: [] };
}

export async function openDataDir(): Promise<string | null> {
  if (!isTauri) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('open_data_dir');
}
