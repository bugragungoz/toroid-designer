// Application state (inputs only). Every computed value comes from the engine.

import { call } from './api';
import type { Converter, CoreShape, Design, Library, Material, OperatingPoint, SolveOptions, Wire } from './types';

/** One design in the comparison: overrides on top of the sidebar design. */
export interface Variant {
  id: number;
  name: string;
  coreId: string;
  stack: number;
  turns: number;
  alOverride: number | null;
  wireD: number | null;
  strands: number | null;
  show: boolean;
}
/** Kept for stored state from version 1. */
export type LiConfig = Variant;

export type Tab = 'point' | 'sweep' | 'compare' | 'map' | 'loss' | 'finder' | 'data';
export type ThemeId = 'bugra' | 'bugra-light' | 'mono';
/** Chart look of exported images: report (white, print), the screen theme, or a fixed theme. */
export type ExportLook = 'report' | 'screen' | ThemeId;

const STORE_KEY = 'toroid-designer/v1';

export const defaultConverter = (): Converter => ({
  topology: 'fsbb',
  vin_min: 10, vin_max: 16.8, vout_min: 1, vout_max: 30, iout_max: 2, p_max: 60,
  fsw_hz: 50_000, eta_boost: 0.9, ocp_a: 10, k_buck_max: 0.5, k_boost_max: 0.4,
  dt_max_c: 40, j_max_a_mm2: 8, mu_min_pct: 40,
});

class AppState {
  lib = $state<Library | null>(null);
  dirs = $state<string[]>([]);
  tab = $state<Tab>('point');

  materialId = $state('26');
  coreId = $state('T90-26');
  stack = $state(2);
  turns = $state(26);
  alOverrideOn = $state(false);
  alOverride = $state(126);
  alTolPct = $state(0);
  biasFit = $state('catalog');
  muFactor = $state(1);
  wire = $state<Wire>({ diameter_mm: 0.8, strands: 2, build_mm: 0.06 });
  cuTemp = $state(20);
  mltOverride = $state<number | null>(null);
  saOverride = $state<number | null>(null);

  conv = $state<Converter>(defaultConverter());
  op = $state<OperatingPoint>({ vin: 12, vout: 24, iout: 2 });
  iterate = $state(true);
  seed = $state<'target_k' | 'l0'>('target_k');

  configs = $state<Variant[]>([
    { id: 1, name: 'Single T90-26 (N=44)', coreId: 'T90-26', stack: 1, turns: 44, alOverride: null, wireD: null, strands: null, show: true },
    { id: 2, name: 'Stacked 2xT90-26 (N=26)', coreId: 'T90-26', stack: 2, turns: 26, alOverride: null, wireD: null, strands: null, show: true },
  ]);
  liImax = $state(12);
  compareSweep = $state(true);

  finderMaterials = $state<string[]>(['26', '52', '18', '8', '40']);
  finderStacks = $state<number[]>([1, 2]);
  finderNmax = $state(120);
  finderMaxOd = $state(0);
  finderMaxHt = $state(0);
  finderOnlyPass = $state(false);

  theme = $state<ThemeId>('bugra');
  settingsOpen = $state(false);

  sweepMin = $state(10);
  sweepMax = $state(70);
  mapMetric = $state('k');
  mapRes = $state(41);

  exportLook = $state<ExportLook>('report');
  exportW = $state(1000);
  exportH = $state(600);
  pngScale = $state(3);
  exportTitle = $state(false);
  /** Default output folder ('' = ask every time). */
  outDir = $state('');
  /** Save straight into outDir without a dialog. */
  quickExport = $state(true);
  nameTemplate = $state('{design}_{chart}_{date}');

  material = $derived.by((): Material | null => {
    const l = this.lib;
    if (!l) return null;
    const mid = this.core?.material ?? this.materialId;
    return l.materials.find((m) => m.id === mid) ?? l.materials[0] ?? null;
  });
  core = $derived.by((): CoreShape | null => {
    const l = this.lib;
    if (!l) return null;
    return l.cores.find((c) => c.id === this.coreId) ?? l.cores[0] ?? null;
  });

  design = $derived.by((): Design | null => {
    const m = this.material;
    const c = this.core;
    if (!m || !c) return null;
    return {
      name: `${this.stack > 1 ? this.stack + 'x' : ''}${c.id} N=${this.turns}`,
      material: m,
      core: c,
      stack: this.stack,
      turns: this.turns,
      al_override_nh: this.alOverrideOn ? this.alOverride : null,
      al_tol_pct: this.alTolPct,
      bias_fit: this.biasFit,
      mu_factor: this.muFactor,
      wire: { ...this.wire },
      cu_temp_c: this.cuTemp,
      mlt_override_cm: this.mltOverride,
      sa_override_cm2: this.saOverride,
    };
  });

  opts = $derived.by((): SolveOptions => ({
    seed: { kind: this.seed },
    iterate: this.iterate,
    tol: 1e-4,
    max_iter: 200,
  }));

  /** Design of a comparison entry: sidebar design with the entry's overrides. */
  configDesign(c: Variant): Design | null {
    const base = this.design;
    const l = this.lib;
    if (!base || !l) return null;
    const core = l.cores.find((x) => x.id === c.coreId) ?? base.core;
    const material = l.materials.find((m) => m.id === core.material) ?? base.material;
    return {
      ...base,
      name: c.name,
      material,
      core,
      stack: c.stack,
      turns: c.turns,
      al_override_nh: c.alOverride,
      wire: { ...base.wire, diameter_mm: c.wireD ?? base.wire.diameter_mm, strands: c.strands ?? base.wire.strands },
    };
  }

  /** Selects a core part; keeps the material filter in sync. */
  setCore(id: string) {
    const c = this.lib?.cores.find((x) => x.id === id);
    if (!c) return;
    this.coreId = id;
    this.materialId = c.material;
    const m = this.lib?.materials.find((x) => x.id === c.material);
    if (m && !m.dc_bias.some((f) => f.id === this.biasFit)) this.biasFit = m.dc_bias[0]?.id ?? 'catalog';
  }

  async init() {
    this.restore();
    // Deep link: #compare, #finder, ... opens that tab.
    const h = typeof location !== 'undefined' ? location.hash.slice(1) : '';
    if (['point', 'sweep', 'compare', 'map', 'loss', 'finder', 'data'].includes(h)) this.tab = h as Tab;
    if (!this.lib) {
      const { loadLibrary } = await import('./api');
      const info = await loadLibrary();
      this.lib = info.library;
      this.dirs = info.dirs;
    }
  }

  async reloadLibrary() {
    const { loadLibrary } = await import('./api');
    const info = await loadLibrary();
    this.lib = info.library;
    this.dirs = info.dirs;
  }

  snapshot() {
    return {
      schema: 2,
      tab: this.tab, materialId: this.materialId, coreId: this.coreId, stack: this.stack, turns: this.turns,
      alOverrideOn: this.alOverrideOn, alOverride: this.alOverride, alTolPct: this.alTolPct, biasFit: this.biasFit,
      muFactor: this.muFactor, wire: this.wire, cuTemp: this.cuTemp, mltOverride: this.mltOverride,
      saOverride: this.saOverride, conv: this.conv, op: this.op, iterate: this.iterate, seed: this.seed,
      configs: this.configs, liImax: this.liImax, sweepMin: this.sweepMin, sweepMax: this.sweepMax,
      mapMetric: this.mapMetric, mapRes: this.mapRes, exportLook: this.exportLook, exportW: this.exportW,
      exportH: this.exportH, pngScale: this.pngScale, exportTitle: this.exportTitle,
      outDir: this.outDir, quickExport: this.quickExport, nameTemplate: this.nameTemplate,
      compareSweep: this.compareSweep, finderMaterials: this.finderMaterials, finderStacks: this.finderStacks,
      finderNmax: this.finderNmax, finderMaxOd: this.finderMaxOd, finderMaxHt: this.finderMaxHt,
      finderOnlyPass: this.finderOnlyPass, theme: this.theme,
    };
  }

  save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify($state.snapshot(this.snapshot())));
    } catch {
      /* storage unavailable */
    }
  }

  restore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      const s = JSON.parse(raw);
      // State saved before schema 2 carries the old default J limit of 6 A/mm²; the default is now 8.
      if (!s.schema && s.conv && s.conv.j_max_a_mm2 === 6) s.conv.j_max_a_mm2 = 8;
      delete s.schema;
      for (const [k, v] of Object.entries(s)) {
        if (k === 'conv') this.conv = { ...defaultConverter(), ...(v as Converter) };
        else if (k === 'configs')
          this.configs = (v as Variant[]).map((c) => ({ ...c, wireD: c.wireD ?? null, strands: c.strands ?? null }));
        else if (k === 'tab' && v === 'li') this.tab = 'compare';
        else if (k in this && v !== undefined) (this as Record<string, unknown>)[k] = v;
      }
    } catch {
      /* ignore corrupt state */
    }
  }

  resetInputs() {
    try {
      localStorage.removeItem(STORE_KEY);
    } catch {
      /* ignore */
    }
    location.reload();
  }
}

export const app = new AppState();

/** Reactive engine query: re-runs when anything read inside `get` changes; stale results are dropped. */
export function useCall<T>(get: () => { cmd: string; args: Record<string, unknown> } | null, delayMs = 0) {
  const s = $state({ data: null as T | null, error: null as string | null, busy: false });
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const req = get();
    if (!req) return;
    const args = $state.snapshot(req.args) as Record<string, unknown>;
    const my = ++seq;
    s.busy = true;
    const run = () =>
      call<T>(req.cmd, args)
        .then((d) => {
          if (my === seq) {
            s.data = d;
            s.error = null;
            s.busy = false;
          }
        })
        .catch((e) => {
          if (my === seq) {
            s.error = String(e?.message ?? e);
            s.busy = false;
          }
        });
    clearTimeout(timer);
    if (delayMs > 0) timer = setTimeout(run, delayMs);
    else run();
  });
  return s;
}
