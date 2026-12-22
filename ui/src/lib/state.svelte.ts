// Application state (inputs only). Every computed value comes from the engine.

import { call } from './api';
import { notify } from './notify.svelte';
import type { Converter, CoreShape, Design, FieldSetup, Library, Material, OperatingPoint, SolveOptions, Wire } from './types';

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

export type Tab = 'overview' | 'field' | 'point' | 'sweep' | 'compare' | 'map' | 'loss' | 'finder' | 'library' | 'data';
/** Main sections in header order (Ctrl+1 ... Ctrl+4), each with its pages. */
export const SECTIONS: { label: string; tabs: [Tab, string][] }[] = [
  { label: 'Design', tabs: [['overview', 'Overview']] },
  { label: 'PCB & EMI', tabs: [['field', 'PCB & EMI']] },
  {
    label: 'Analysis',
    tabs: [
      ['loss', 'Losses and limits'],
      ['point', 'Operating points'],
      ['map', 'Vin–Vout map'],
      ['sweep', 'Turns sweep'],
    ],
  },
  {
    label: 'Cores',
    tabs: [
      ['finder', 'Core finder'],
      ['compare', 'Compare'],
      ['library', 'Library'],
      ['data', 'Material data'],
    ],
  },
];
export const TABS: [Tab, string][] = SECTIONS.flatMap((s) => s.tabs);
/** Operating point shown by the overview (schematic, waveform, bias excursion). */
export type PointKey = 'buck_ripple' | 'boost_current' | 'boost_ripple' | 'custom';
export type ThemeId = 'bugra' | 'bugra-light' | 'mono';
/** Chart look of exported images: report (white, print), the screen theme, or a fixed theme. */
export type ExportLook = 'report' | 'screen' | ThemeId;

const STORE_KEY = 'toroid-designer/v1';

/** Design state of a project: saved in the project file, tracked for unsaved changes and undo.
 *  Everything else is a view setting (also saved in the file) or a per-user preference. */
export const DESIGN_KEYS = [
  'projectName', 'notes', 'materialId', 'coreId', 'stack', 'turns', 'alOverrideOn', 'alOverride', 'alTolPct',
  'biasFit', 'muFactor', 'wire', 'cuTemp', 'cuTempAuto', 'acLoss', 'mltOverride', 'saOverride', 'conv', 'op', 'iterate', 'seed',
  'configs', 'field',
] as const;
/** Analysis and view settings saved with the project; changing them is not an unsaved change. */
const VIEW_KEYS = [
  'liImax', 'compareSweep', 'sweepMin', 'sweepMax', 'mapMetric', 'mapRes', 'finderMaterials', 'finderStacks',
  'finderNmax', 'finderMaxOd', 'finderMaxHt', 'finderOnlyPass', 'overviewPoint',
] as const;
/** Everything a .toroid file holds. */
export const PROJECT_KEYS = [...DESIGN_KEYS, ...VIEW_KEYS] as const;
/** Keys that undo / redo restores (the name and the notes keep their native text undo). */
const HISTORY_KEYS = DESIGN_KEYS.filter((k) => k !== 'projectName' && k !== 'notes');
const PREF_KEYS = [
  'tab', 'theme', 'exportLook', 'exportW', 'exportH', 'pngScale', 'exportTitle', 'outDir', 'quickExport',
  'nameTemplate', 'recent', 'filePath', 'savedJson',
] as const;
const HISTORY_MAX = 200;
const RECENT_MAX = 8;
/** Longest stored list that is applied (compare entries, finder filters). */
const LIST_MAX = 100;
/** Bounds for stored numbers that size engine work or drawings. A file can hold any value; these
 *  keep a hostile or broken one from starting a sweep, map or drawing without end. */
const BOUNDS: Record<string, [number, number]> = {
  stack: [1, 99],
  turns: [1, 10_000],
  'wire.strands': [1, 1_000],
  'configs.stack': [1, 99],
  'configs.turns': [1, 10_000],
  'configs.strands': [1, 1_000],
  finderStacks: [1, 99],
  finderNmax: [1, 100_000],
  sweepMin: [1, 10_000],
  sweepMax: [1, 10_000],
  mapRes: [3, 201],
};
/** Longest stored text that is applied (longer text is cut): names, ids and folders are short;
 *  the notes may be long, but a broken or hostile file must not slow every keystroke down. */
const TEXT_MAX = 4_096;
const NOTES_MAX = 1_000_000;
/** Text fields with a fixed set of values. */
const ENUMS: Record<string, readonly string[]> = {
  'conv.topology': ['fsbb', 'buck', 'boost'],
  seed: ['target_k', 'l0'],
  'field.mount': ['flat', 'upright'],
  'field.return_turn': ['none', 'face', 'outside'],
  overviewPoint: ['buck_ripple', 'boost_current', 'boost_ripple', 'custom'],
  theme: ['bugra', 'bugra-light', 'mono'],
  exportLook: ['report', 'screen', 'bugra', 'bugra-light', 'mono'],
};

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * A stored value (project file, history entry, local storage) checked against the default of its
 * field `path`: the same JSON type, finite numbers within BOUNDS, values of ENUMS, objects with the
 * default's fields only (a missing or unfit field keeps the default), lists item by item against
 * the default's first item (unfit items are dropped). A null default stands for "null or a
 * number". Returns undefined when the value does not fit.
 */
function fit(def: unknown, v: unknown, path: string): unknown {
  if (def === null) return v === null ? null : fit(0, v, path);
  if (typeof def === 'number') {
    if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
    const b = BOUNDS[path];
    return b ? Math.min(b[1], Math.max(b[0], v)) : v;
  }
  if (typeof def !== 'object') {
    if (typeof v !== typeof def || (ENUMS[path] && !ENUMS[path].includes(v as string))) return undefined;
    const max = path === 'notes' ? NOTES_MAX : TEXT_MAX;
    return typeof v === 'string' && v.length > max ? v.slice(0, max) : v;
  }
  if (Array.isArray(def)) {
    if (!Array.isArray(v)) return undefined;
    return v.slice(0, LIST_MAX).map((x) => fit(def[0], x, path)).filter((x) => x !== undefined);
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, d] of Object.entries(def)) {
    const x = own(v, k) ? fit(d, (v as Record<string, unknown>)[k], `${path}.${k}`) : undefined;
    out[k] = x === undefined ? d : x;
  }
  return out;
}

export const defaultConverter = (): Converter => ({
  topology: 'fsbb',
  vin_min: 10, vin_max: 16.8, vout_min: 1, vout_max: 30, iout_max: 2, p_max: 60,
  fsw_hz: 50_000, eta_boost: 0.9, ocp_a: 10, k_buck_max: 0.5, k_boost_max: 0.4,
  dt_max_c: 40, j_max_a_mm2: 8, mu_min_pct: 40, t_amb_c: 25,
});

export const defaultField = (): FieldSetup => ({
  board_w_mm: 80, board_h_mm: 60, x_mm: 30, y_mm: 30, rot_deg: 0, mount: 'flat', standoff_mm: 1, gap_deg: 30,
  return_turn: 'none', plane: true, plane_depth_mm: 0.2, plane_cu_um: 35, keepout: false, keepout_mm: 1,
  victim: { x_mm: 62, y_mm: 30, w_mm: 10, h_mm: 5 }, map_z_mm: 1,
});

class AppState {
  lib = $state<Library | null>(null);
  dirs = $state<string[]>([]);
  tab = $state<Tab>('overview');

  /** Project file: name, free-text notes, path on disk (desktop) and the JSON last saved or opened. */
  projectName = $state('Untitled');
  notes = $state('');
  filePath = $state<string | null>(null);
  savedJson = $state<string | null>(null);
  recent = $state<string[]>([]);
  overviewPoint = $state<PointKey>('boost_current');

  aboutOpen = $state(false);
  shortcutsOpen = $state(false);
  canUndo = $state(false);
  canRedo = $state(false);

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
  /** Fixed copper temperature for Rdc [°C], used when `cuTempAuto` is off. */
  cuTemp = $state(20);
  /** Copper at ambient + temperature rise (iterated by the engine). Projects of 0.1.x, which do not
   *  have it, open with it on. */
  cuTempAuto = $state(true);
  /** AC resistance of the ripple and the duty cycle in the core loss (engine `ac_loss`). */
  acLoss = $state(true);
  mltOverride = $state<number | null>(null);
  saOverride = $state<number | null>(null);

  conv = $state<Converter>(defaultConverter());
  op = $state<OperatingPoint>({ vin: 12, vout: 24, iout: 2 });
  iterate = $state(true);
  seed = $state<'target_k' | 'l0'>('target_k');

  /** Placement on the board for the near-field page. */
  field = $state<FieldSetup>(defaultField());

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
      cu_temp_auto: this.cuTempAuto,
      ac_loss: this.acLoss,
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

  /** JSON of the design part of the project; equal JSON means no unsaved change. */
  projectJson = $derived.by(() => this.keysJson(DESIGN_KEYS));
  /** True when the project differs from the file last saved or opened. */
  dirty = $derived(this.savedJson !== null && this.projectJson !== this.savedJson);

  /** Project state of a new project (the start-up defaults). */
  readonly initialProject: string;
  /** Defaults of the project fields and the preferences: the shape stored values are checked against. */
  private readonly defaults: Record<string, unknown>;
  private past: string[] = [];
  private future: string[] = [];
  private current = '';

  constructor() {
    this.initialProject = JSON.stringify(this.projectSnapshot());
    this.defaults = { ...JSON.parse(this.initialProject), ...JSON.parse(this.keysJson(PREF_KEYS)) };
  }

  private keysJson(keys: readonly string[]): string {
    const o: Record<string, unknown> = {};
    for (const k of keys) o[k] = $state.snapshot((this as Record<string, unknown>)[k]);
    return JSON.stringify(o);
  }

  /** Plain copy of the project part of the state (what a .toroid file holds). */
  projectSnapshot(): Record<string, unknown> {
    return JSON.parse(this.keysJson(PROJECT_KEYS));
  }

  /** Applies a stored project (file, history entry or local storage). Only the project fields are
   *  read, each checked against its default (`fit`); unknown keys and unfit values are ignored.
   *  A part that is not in the library is replaced (`replaceMissingCore`) unless `swap` is false;
   *  the notice for the user is returned. */
  applyProject(s: Record<string, unknown>, swap = true): string | null {
    for (const k of PROJECT_KEYS) {
      if (!own(s, k)) continue;
      const v = fit(this.defaults[k], s[k], k);
      if (v === undefined) continue;
      if (k === 'configs') {
        // Compare entries are keyed by id: renumber a list with repeated ids.
        const list = v as Variant[];
        if (new Set(list.map((c) => c.id)).size < list.length) list.forEach((c, i) => (c.id = i + 1));
      }
      (this as Record<string, unknown>)[k] = v;
    }
    return swap ? this.replaceMissingCore() : null;
  }

  /** A part that is not in the library (a project from another computer, a removed data file) is
   *  replaced by the first part. A measured AL belongs to the part it was measured on, so it is
   *  turned off, as when another part is picked. Returns a notice for the user, or null. */
  replaceMissingCore(): string | null {
    const lib = this.lib;
    if (!lib || !lib.cores.length || lib.cores.some((c) => c.id === this.coreId)) return null;
    const missing = this.coreId;
    this.setCore(lib.cores[0].id);
    const al = this.alOverrideOn;
    this.alOverrideOn = false;
    return `Part ${missing} is not in the library: ${this.coreId} is used instead${al ? ' and the measured AL is turned off' : ''}.`;
  }

  /** A saved project JSON of an older version with the fields it lacks at their defaults, as
   *  `applyProject` reads it: fields added since then alone are not an unsaved change. */
  private normalizeSaved(json: string): string {
    try {
      const s = JSON.parse(json);
      if (!s || typeof s !== 'object' || Array.isArray(s)) return json;
      const o: Record<string, unknown> = {};
      for (const k of DESIGN_KEYS) {
        const v = own(s, k) ? fit(this.defaults[k], s[k], k) : undefined;
        o[k] = v === undefined ? this.defaults[k] : v;
      }
      return JSON.stringify(o);
    } catch {
      return json;
    }
  }

  /** Marks the project as saved (after save, open or new); `json` is the state that was written. */
  markSaved(json = this.projectJson) {
    this.savedJson = json;
  }

  addRecent(path: string) {
    this.recent = [path, ...this.recent.filter((p) => p.toLowerCase() !== path.toLowerCase())].slice(0, RECENT_MAX);
  }

  removeRecent(path: string) {
    this.recent = this.recent.filter((p) => p !== path);
  }

  // Undo / redo over the design inputs. App calls record() shortly after each change.
  private historyJson(): string {
    return this.keysJson(HISTORY_KEYS);
  }

  private syncHistory() {
    this.canUndo = this.past.length > 0;
    this.canRedo = this.future.length > 0;
  }

  record() {
    const j = this.historyJson();
    if (j === this.current) return;
    if (this.current) {
      this.past.push(this.current);
      if (this.past.length > HISTORY_MAX) this.past.shift();
    }
    this.current = j;
    this.future = [];
    this.syncHistory();
  }

  resetHistory() {
    this.past = [];
    this.future = [];
    this.current = this.historyJson();
    this.syncHistory();
  }

  undo() {
    this.record();
    const prev = this.past.pop();
    if (prev === undefined) return;
    this.future.push(this.current);
    this.applyProject(JSON.parse(prev));
    this.current = this.historyJson();
    this.syncHistory();
  }

  redo() {
    // An edit not yet recorded ends the redo list instead of being lost.
    this.record();
    const next = this.future.pop();
    if (next === undefined) return;
    this.past.push(this.current);
    this.applyProject(JSON.parse(next));
    this.current = this.historyJson();
    this.syncHistory();
  }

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
    if (TABS.some(([t]) => t === h)) this.tab = h as Tab;
    if (!this.lib) {
      const { loadLibrary } = await import('./api');
      const info = await loadLibrary();
      this.lib = info.library;
      this.dirs = info.dirs;
    }
    const swapped = this.replaceMissingCore();
    if (swapped) notify(swapped);
    if (this.savedJson === null) this.markSaved();
    this.resetHistory();
  }

  async reloadLibrary() {
    const { loadLibrary } = await import('./api');
    const info = await loadLibrary();
    this.lib = info.library;
    this.dirs = info.dirs;
  }

  /** Everything kept between sessions: the project plus the preferences. */
  snapshot() {
    const o: Record<string, unknown> = { schema: 3, ...this.projectSnapshot() };
    for (const k of PREF_KEYS) o[k] = $state.snapshot((this as Record<string, unknown>)[k]);
    return o;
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
      // First start of a version with the overview: open it instead of the last tab.
      const upgraded = (Number(s.schema) || 0) < 3;
      delete s.schema;
      this.applyProject(s);
      // Preferences are checked like the project fields: a broken entry keeps its default.
      for (const k of PREF_KEYS) {
        if (!own(s, k)) continue;
        const v = s[k];
        if (k === 'tab') {
          if (!upgraded) this.tab = TABS.some(([t]) => t === v) ? (v as Tab) : 'overview';
        } else if (k === 'filePath') {
          if (v === null || typeof v === 'string') this.filePath = v;
        } else if (k === 'savedJson') {
          if (v === null || typeof v === 'string') this.savedJson = v === null ? null : this.normalizeSaved(v);
        } else if (k === 'recent') {
          if (Array.isArray(v)) this.recent = v.filter((p): p is string => typeof p === 'string' && p !== '').slice(0, RECENT_MAX);
        } else {
          const x = fit(this.defaults[k], v, k);
          if (x !== undefined) (this as Record<string, unknown>)[k] = x;
        }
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
    // A new request, or none, makes every earlier one stale (also a delayed one not sent yet).
    clearTimeout(timer);
    const my = ++seq;
    if (!req) {
      // No request, no result: an earlier result belongs to other inputs.
      s.data = null;
      s.error = null;
      s.busy = false;
      return;
    }
    const args = $state.snapshot(req.args) as Record<string, unknown>;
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
    if (delayMs > 0) timer = setTimeout(run, delayMs);
    else run();
    // Leaving the view cancels a delayed query that has not been sent yet.
    return () => clearTimeout(timer);
  });
  return s;
}
