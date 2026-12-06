<script module lang="ts">
  type SortKey = 'part' | 'material' | 'od' | 'id' | 'ht' | 'al' | 'le' | 'ae' | 've' | 'mass';

  /** View state, kept while the app runs (the view is created again on every tab switch). */
  const ui = $state({
    view: 'parts' as 'parts' | 'materials',
    q: '',
    /** Material filter (ids); empty = every material. */
    mats: [] as string[],
    /** Text of the number filters as typed; empty = no limit. */
    odMax: '',
    alMin: '',
    alMax: '',
    sort: 'part' as SortKey,
    asc: true,
    /** Part shown in the detail panel; null = the part of the working design. */
    sel: null as string | null,
  });
</script>

<script lang="ts">
  // Library browser: every core part with filters, a sortable table and a detail panel with the
  // to-scale preview of the part wound with the working winding; one card per material.
  import { onMount, tick } from 'svelte';
  import { app, useCall, type Variant } from '../lib/state.svelte';
  import type { Check, CoreShape, Design, LossSummary, Material, WindingLayout } from '../lib/types';
  import { paletteFor, type Palette } from '../lib/chart';
  import { coreFinish, drawCore, paintColor, type CoreDrawInput, type CoreFinish } from '../lib/draw/core';
  import type { Drawing } from '../lib/draw/svg';
  import { fx, milli, sig, slug, toCsv } from '../lib/format';
  import { exportFile } from '../lib/export';
  import { notify } from '../lib/notify.svelte';
  import { materialOrder, partOrder, queryTokens, scoreCore } from '../components/CoreSearch.svelte';
  import Figure from '../components/Figure.svelte';
  import { wireMm } from '../lib/wire';

  // ------------------------------------------------------------------------------------------
  // Data

  const cores = $derived(app.lib?.cores ?? []);
  const mats = $derived((app.lib?.materials ?? []).slice().sort(materialOrder));
  const matById = $derived(new Map(mats.map((m) => [m.id, m])));
  const partsOf = $derived.by(() => {
    const n = new Map<string, number>();
    for (const c of cores) n.set(c.material, (n.get(c.material) ?? 0) + 1);
    return n;
  });

  /** Placeholder core for the finish of a material on its own (no size, so no Parylene). */
  const NO_CORE: CoreShape = {
    id: '', shape: '', material: '', od_mm: 0, id_mm: 0, ht_mm: 0, tol_in: { od: 0, id: 0, ht: 0 },
    al_nh: 0, al_tol_pct: 0, le_cm: 0, ae_cm2: 0, ve_cm3: 0, sa_cm2: 0, mlt_cm: 0, sources: {},
  };
  function matFinish(m: Material): CoreFinish {
    return coreFinish(NO_CORE, m);
  }
  function partFinish(c: CoreShape): CoreFinish | null {
    const m = matById.get(c.material);
    return m ? coreFinish(c, m) : null;
  }

  // ------------------------------------------------------------------------------------------
  // Filters and sorting

  /** Number filter text to a limit: empty = no limit, null for text that is not a number. */
  function limitOf(s: string): number | null | undefined {
    const t = String(s ?? '').trim().replace(',', '.');
    if (!t) return undefined;
    const v = Number(t);
    return Number.isFinite(v) && v >= 0 ? v : null;
  }
  const odMax = $derived(limitOf(ui.odMax));
  const alMin = $derived(limitOf(ui.alMin));
  const alMax = $derived(limitOf(ui.alMax));
  /** Field states for the number filters: text that is not a number, or AL min above AL max. */
  const alSwapped = $derived(typeof alMin === 'number' && typeof alMax === 'number' && alMin > alMax);

  const tokens = $derived(queryTokens(ui.q));
  const filtersOn = $derived(!!ui.q.trim() || ui.mats.length > 0 || !!ui.odMax.trim() || !!ui.alMin.trim() || !!ui.alMax.trim());

  const filtered = $derived(
    cores.filter((c) => {
      if (ui.mats.length && !ui.mats.includes(c.material)) return false;
      if (typeof odMax === 'number' && !(c.od_mm <= odMax)) return false;
      if (typeof alMin === 'number' && !(c.al_nh >= alMin)) return false;
      if (typeof alMax === 'number' && !(c.al_nh <= alMax)) return false;
      return !tokens.length || scoreCore(tokens, c, matById.get(c.material)) !== null;
    }),
  );

  interface Col {
    key: SortKey;
    label: string;
    unit: string;
    title: string;
    num: (c: CoreShape) => number | null;
    fmt: (c: CoreShape) => string;
  }
  const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const NUM_COLS: Col[] = [
    { key: 'od', label: 'OD', unit: 'mm', title: 'Outer diameter, nominal', num: (c) => finite(c.od_mm), fmt: (c) => fx(c.od_mm, 2) },
    { key: 'id', label: 'ID', unit: 'mm', title: 'Inner diameter, nominal', num: (c) => finite(c.id_mm), fmt: (c) => fx(c.id_mm, 2) },
    { key: 'ht', label: 'HT', unit: 'mm', title: 'Height, nominal', num: (c) => finite(c.ht_mm), fmt: (c) => fx(c.ht_mm, 2) },
    { key: 'al', label: 'AL', unit: 'nH/N²', title: 'Inductance factor, nominal', num: (c) => finite(c.al_nh), fmt: (c) => fx(c.al_nh, 1) },
    { key: 'le', label: 'le', unit: 'cm', title: 'Magnetic path length', num: (c) => finite(c.le_cm), fmt: (c) => fx(c.le_cm, 2) },
    { key: 'ae', label: 'Ae', unit: 'cm²', title: 'Effective cross-section', num: (c) => finite(c.ae_cm2), fmt: (c) => sig(c.ae_cm2, 3) },
    { key: 've', label: 'Ve', unit: 'cm³', title: 'Effective volume', num: (c) => finite(c.ve_cm3), fmt: (c) => sig(c.ve_cm3, 3) },
    { key: 'mass', label: 'Mass', unit: 'g', title: 'Mass (listed in single-part data only)', num: (c) => finite(c.mass_g), fmt: (c) => (finite(c.mass_g) === null ? '-' : fx(c.mass_g, 1)) },
  ];

  function matCompare(a: CoreShape, b: CoreShape): number {
    const ma = matById.get(a.material);
    const mb = matById.get(b.material);
    if (ma && mb) return materialOrder(ma, mb);
    return String(a.material).localeCompare(String(b.material));
  }

  const view = $derived.by(() => {
    const dir = ui.asc ? 1 : -1;
    const col = NUM_COLS.find((x) => x.key === ui.sort);
    return filtered.slice().sort((a, b) => {
      if (ui.sort === 'part') return dir * partOrder(a, b);
      if (ui.sort === 'material') return dir * matCompare(a, b) || partOrder(a, b);
      if (!col) return partOrder(a, b);
      const x = col.num(a);
      const y = col.num(b);
      // Missing values last in both directions.
      if (x === null || y === null) return x === y ? partOrder(a, b) : x === null ? 1 : -1;
      return dir * (x - y) || partOrder(a, b);
    });
  });

  function sortBy(k: SortKey) {
    if (ui.sort === k) ui.asc = !ui.asc;
    else {
      ui.sort = k;
      ui.asc = true;
    }
  }
  function ariaSort(k: SortKey): 'ascending' | 'descending' | 'none' {
    return ui.sort === k ? (ui.asc ? 'ascending' : 'descending') : 'none';
  }
  function toggleMat(id: string) {
    ui.mats = ui.mats.includes(id) ? ui.mats.filter((x) => x !== id) : [...ui.mats, id];
  }
  function clearFilters() {
    ui.q = '';
    ui.mats = [];
    ui.odMax = '';
    ui.alMin = '';
    ui.alMax = '';
  }

  async function exportCsv() {
    const header = ['Part', 'Shape', 'Material', 'Colour code or finish', ...NUM_COLS.map((c) => `${c.label} ${c.unit}`)];
    const rows = view.map((c) => [
      c.id,
      c.shape,
      matById.get(c.material)?.name ?? c.material,
      partFinish(c)?.label ?? '',
      ...NUM_COLS.map((col) => col.num(c)),
    ]);
    const path = await exportFile('core library', 'csv', toCsv(header, rows));
    if (path) notify(`Saved ${path}`);
  }

  // ------------------------------------------------------------------------------------------
  // Selection and keyboard navigation in the table

  const selId = $derived(ui.sel ?? app.coreId);
  const sel = $derived(cores.find((c) => c.id === selId) ?? null);
  const selMat = $derived(sel ? (matById.get(sel.material) ?? null) : null);
  const selFinish = $derived(sel ? partFinish(sel) : null);
  /** The selected part is a row of the (filtered) table. */
  const selListed = $derived(view.some((c) => c.id === selId));
  /** The one part button in the tab order (roving tab stop): the selected row, else the first. */
  const focusId = $derived(selListed ? selId : (view[0]?.id ?? ''));

  let scroller = $state<HTMLDivElement>();

  function rowEl(id: string): HTMLTableRowElement | null {
    return scroller?.querySelector<HTMLTableRowElement>(`tr[data-id="${CSS.escape(id)}"]`) ?? null;
  }
  /** Scrolls the table (only the table, not the page) so that a row is visible. */
  function reveal(id: string, center = false) {
    const r = rowEl(id);
    const s = scroller;
    if (!r || !s) return;
    const head = s.querySelector('thead')?.getBoundingClientRect().height ?? 0;
    const top = r.offsetTop - head;
    const bottom = r.offsetTop + r.offsetHeight;
    if (center) {
      // Centred, in whole rows so that no row is cut under the sticky header.
      const rh = r.offsetHeight || 1;
      s.scrollTop = Math.max(0, Math.round((top - (s.clientHeight - head - rh) / 2) / rh) * rh);
    } else if (top < s.scrollTop) s.scrollTop = top;
    else if (bottom > s.scrollTop + s.clientHeight) s.scrollTop = bottom - s.clientHeight;
  }

  function select(id: string) {
    ui.sel = id;
  }

  async function onRowKey(e: KeyboardEvent) {
    const i = view.findIndex((c) => c.id === selId);
    let j: number;
    switch (e.key) {
      case 'ArrowDown':
        j = i + 1;
        break;
      case 'ArrowUp':
        j = i - 1;
        break;
      case 'PageDown':
        j = i + 12;
        break;
      case 'PageUp':
        j = i - 12;
        break;
      case 'Home':
        j = 0;
        break;
      case 'End':
        j = view.length - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    if (!view.length) return;
    const c = view[Math.max(0, Math.min(view.length - 1, i < 0 ? 0 : j))];
    ui.sel = c.id;
    await tick();
    reveal(c.id);
    rowEl(c.id)?.querySelector<HTMLButtonElement>('button.pick')?.focus({ preventScroll: true });
  }

  onMount(() => {
    // Show the selected part when the view opens.
    void tick().then(() => reveal(selId, true));
  });

  // ------------------------------------------------------------------------------------------
  // Detail panel: the selected part with the working stack, turns and wire

  /** Working design with the selected part. A measured AL and geometry overrides belong to the
   *  working core, so they apply only when the selected part is that core. */
  const selDesign = $derived.by((): Design | null => {
    const b = app.design;
    if (!b || !sel || !selMat) return null;
    const same = sel.id === b.core.id;
    return {
      ...b,
      name: `${b.stack > 1 ? `${b.stack}x` : ''}${sel.id} N=${b.turns}`,
      material: selMat,
      core: sel,
      al_override_nh: same ? b.al_override_nh : null,
      bias_fit: selMat.dc_bias.some((f) => f.id === b.bias_fit) ? b.bias_fit : (selMat.dc_bias[0]?.id ?? b.bias_fit),
      mlt_override_cm: same ? b.mlt_override_cm : null,
      sa_override_cm2: same ? b.sa_override_cm2 : null,
    };
  });

  const layoutQ = useCall<WindingLayout>(() => (selDesign ? { cmd: 'winding_layout', args: { design: selDesign } } : null));
  const lossQ = useCall<LossSummary>(
    () => (selDesign ? { cmd: 'losses', args: { design: selDesign, converter: app.conv, opts: app.opts, op: app.op } } : null),
    120,
  );

  /** Caption lines of the drawing (engine values). */
  function captionOf(S: LossSummary): string[] {
    return [
      `L0 ${fx(S.custom.l0_uh, 1)} µH`,
      `AL ${fx(S.custom.al_nh, 1)} nH/N²`,
      `Rdc ${fx(milli(S.winding.rdc_ohm), 1)} mΩ`,
      `MLT ${fx(S.winding.mlt_cm, 2)} cm`,
      `Wire length ${fx(S.winding.length_m, 2)} m`,
    ];
  }

  // The preview changes in one step once the layout and the losses of the new part are both in,
  // so the drawing never mixes two parts while the selection moves.
  let shown = $state<CoreDrawInput | null>(null);
  $effect(() => {
    const L = layoutQ.data;
    const S = lossQ.data;
    if (layoutQ.busy || lossQ.busy) return;
    if (!sel || !selMat || layoutQ.error || !L) {
      shown = null;
      return;
    }
    shown = { core: sel, material: selMat, layout: L, stack: app.stack, caption: S && !lossQ.error ? captionOf(S) : [] };
  });

  let figW = $state(0);
  function drawSel(p: Palette): Drawing | null {
    if (!shown) return null;
    // On screen at the width it is shown (text at the screen size); exports at the default size.
    const screen = p === paletteFor(app.theme);
    return drawCore(shown, p, { width: screen && figW > 0 ? Math.max(320, figW - 26) : undefined });
  }

  /** Key results of the selected part from the engine's `losses`, coloured by its checks. */
  interface Tile {
    id: string;
    k: string;
    v: string;
    u: string;
    sub: string;
    state: 'ok' | 'bad' | '';
    title: string;
  }
  const TILE: Record<string, { k: string; d: number; u: string; t: string }> = {
    k_buck: { k: 'K buck', d: 3, u: '', t: 'Buck mode K = ΔI max / IL max over the Vin–Vout range' },
    k_boost: { k: 'K boost', d: 3, u: '', t: 'Boost mode K = ΔI max / IL max over the Vin–Vout range' },
    ipk_ocp: { k: 'Ipk max', d: 2, u: 'A', t: 'Highest peak current against the OCP limit' },
    mu_min: { k: '%µ min', d: 1, u: '%', t: 'Lowest %µ at the peak current' },
    dt: { k: 'ΔT max', d: 1, u: '°C', t: 'Highest temperature rise' },
    j: { k: 'J max', d: 2, u: 'A/mm²', t: 'Highest current density (DC plus ripple)' },
    fit_full: { k: 'Passes', d: 0, u: '', t: 'Passes against the catalog full winding (45 % of the ID left free)' },
  };
  /** Hover text of a check tile: what it checks and where the worst case is. */
  function tileTitle(c: Check, t: string): string {
    return /^Vin /.test(c.at) ? `${t}. Worst case at ${c.at}.` : `${t}.`;
  }
  const RULE: Record<string, string> = { le: '≤', ge: '≥', lt: '<' };
  function limitText(c: Check, d: number, u: string): string {
    const lim = c.id === 'fit_full' ? `${fx(c.limit, 0)} per table` : `${fx(c.limit, d)}${u ? ` ${u}` : ''}`;
    return `${RULE[c.rule] ?? ''} ${lim}`.trim();
  }
  const tiles = $derived.by((): Tile[] => {
    const S = lossQ.data;
    if (!S) return [];
    const out: Tile[] = [
      { id: 'l0', k: 'L0', v: fx(S.custom.l0_uh, 1), u: 'µH', sub: `AL ${fx(S.custom.al_nh, 1)} nH/N²`, state: '', title: 'Inductance without DC bias' },
      { id: 'rdc', k: 'Rdc', v: fx(milli(S.winding.rdc_ohm), 1), u: 'mΩ', sub: `${fx(S.winding.length_m, 2)} m of wire`, state: '', title: `DC resistance at ${S.winding.rdc_temp_c} °C` },
    ];
    S.checks.forEach((c, i) => {
      if (c.rule === 'info') return;
      const t = TILE[c.id] ?? { k: c.label, d: 3, u: c.unit, t: c.label };
      out.push({ id: `${i}-${c.id}`, k: t.k, v: fx(c.value, t.d), u: t.u, sub: limitText(c, t.d, t.u), state: c.pass ? 'ok' : 'bad', title: tileTitle(c, t.t) });
    });
    return out;
  });
  // Acceptance checks only, as the header and the overview count them; information rows always pass.
  const accepted = $derived((lossQ.data?.checks ?? []).filter((c) => c.rule !== 'info'));
  const failing = $derived(accepted.filter((c) => !c.pass));
  const nChecks = $derived(accepted.length);

  // ------------------------------------------------------------------------------------------
  // Actions

  const inUse = $derived(!!sel && sel.id === app.coreId);
  const inCompare = $derived(
    !!sel && app.configs.some((v) => v.coreId === sel.id && v.stack === app.stack && v.turns === app.turns && v.wireD === null && v.strands === null),
  );

  function variantName(c: CoreShape): string {
    return `${app.stack > 1 ? `${app.stack}x` : ''}${c.id} N=${app.turns}`;
  }

  function useCore(c: CoreShape) {
    if (c.id !== app.coreId) {
      const before = app.coreId;
      // A measured AL belongs to the core it was measured on.
      const alOff = app.alOverrideOn;
      app.setCore(c.id);
      if (alOff) app.alOverrideOn = false;
      notify(alOff ? `Using ${c.id}. The measured AL of ${before} is turned off.` : `Using ${c.id}.`);
    }
    ui.sel = c.id;
    app.tab = 'overview';
  }

  function addCompare(c: CoreShape) {
    const id = Math.max(0, ...app.configs.map((v) => v.id)) + 1;
    const v: Variant = {
      id,
      name: variantName(c),
      coreId: c.id,
      stack: app.stack,
      turns: app.turns,
      alOverride: c.id === app.coreId && app.alOverrideOn ? app.alOverride : null,
      wireD: null,
      strands: null,
      show: true,
    };
    app.configs = [...app.configs, v];
    notify(`Added ${v.name} to Compare (${app.configs.length} designs).`);
  }

  async function showMaterial(id: string) {
    ui.view = 'materials';
    await tick();
    document.getElementById(`mat-${slug(id)}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function showParts(id: string) {
    clearFilters();
    ui.mats = [id];
    ui.view = 'parts';
  }

  // ------------------------------------------------------------------------------------------
  // Presentation helpers

  const PRETTY: Record<string, string> = {
    geometry: 'Geometry',
    geometry_al: 'Geometry and AL',
    tolerance: 'Tolerance',
    al_nh: 'AL',
    le_ae_ve: 'le, Ae and Ve',
    wa: 'WA',
    wa_sa_mlt: 'WA, SA and MLT',
    mlt_sa: 'MLT and SA',
    winding_table: 'Winding table',
    mass: 'Mass',
  };
  function prettyKey(k: string): string {
    if (PRETTY[k]) return PRETTY[k];
    const s = k.replace(/_/g, ' ').trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  /** mm value of an optional field, '-' when not listed. */
  function opt(v: number | null | undefined, d = 2): string {
    return finite(v) === null ? '-' : fx(v as number, d);
  }

  /** Tolerance in inches as listed in the catalog. */
  function tolText(c: CoreShape): string {
    const t = c.tol_in;
    if (!t || ![t.od, t.id, t.ht].some((x) => finite(x))) return 'Not listed';
    return `±${fx(t.od, 3)} / ±${fx(t.id, 3)} / ±${fx(t.ht, 3)} in`;
  }

  /** AL tolerance of the part, else the material's catalog tolerance. */
  function alTol(c: CoreShape, m: Material | null): string {
    if (finite(c.al_tol_pct) && c.al_tol_pct > 0) return `±${fx(c.al_tol_pct, 0)} %`;
    if (m && finite(m.al_tolerance_pct) && m.al_tolerance_pct > 0) return `±${fx(m.al_tolerance_pct, 0)} % (material)`;
    return 'tolerance not listed';
  }

  interface WTable {
    awg: number[];
    d: number[];
    single: number[];
    full: number[];
    rSingle: number[];
    rFull: number[];
    source: string;
  }
  /** Catalog winding table of a part (unknown shape in user files: read defensively). */
  function windingTable(c: CoreShape): WTable | null {
    const t = c.winding_table as Record<string, unknown> | null | undefined;
    if (!t || typeof t !== 'object') return null;
    const arr = (k: string) => (Array.isArray(t[k]) ? (t[k] as unknown[]).map((x) => (typeof x === 'number' ? x : NaN)) : []);
    const d = arr('diameter_mm');
    if (!d.length) return null;
    return {
      awg: arr('awg'),
      d,
      single: arr('single_layer_turns'),
      full: arr('full_winding_turns'),
      rSingle: arr('single_layer_rdc_ohm'),
      rFull: arr('full_winding_rdc_ohm'),
      source: typeof t.source === 'string' ? t.source : '',
    };
  }
  const wt = $derived(sel ? windingTable(sel) : null);
  /** Row of the table closest to the working bare diameter. */
  const wtNear = $derived.by(() => {
    if (!wt) return -1;
    const d0 = app.wire.diameter_mm;
    if (!(d0 > 0)) return -1;
    let best = -1;
    let dist = Infinity;
    wt.d.forEach((d, i) => {
      const e = d > 0 ? Math.abs(Math.log(d / d0)) : Infinity;
      if (e < dist) {
        dist = e;
        best = i;
      }
    });
    return best;
  });

  // Materials: model formulas and coefficients.
  const SUP: Record<string, string> = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
  /** Coefficient in engineering form: 13.1, 0.00505, 1.1·10⁸, 1.9·10⁻¹³. */
  function coef(v: unknown): string {
    if (typeof v !== 'number' || !Number.isFinite(v)) return String(v ?? '-');
    if (v === 0) return '0';
    const a = Math.abs(v);
    if (a >= 1e5 || a < 1e-3) {
      const [m, e] = v.toExponential(3).split('e');
      const mant = String(+m);
      const exp = [...String(Number(e))].map((ch) => SUP[ch] ?? ch).join('');
      return `${mant === '1' ? '' : mant === '-1' ? '-' : `${mant}·`}10${exp}`;
    }
    return String(+v.toPrecision(5));
  }
  const GREEK: Record<string, string> = { alpha: 'α', beta: 'β' };
  function coefs(o: Record<string, unknown>): [string, string][] {
    return Object.entries(o)
      .filter(([, v]) => typeof v === 'number')
      .map(([k, v]) => [GREEK[k] ?? k, coef(v)]);
  }
  function biasFormula(model: string): string {
    if (model === 'rational_sqrt') return '%µ = √((a + c·H + e·H²) / (1 + b·H + d·H²))';
    if (model === 'inverse_power') return '%µ = 1 / (a + b·H^c) + d';
    return `Model '${model}'`;
  }
  interface LossPoint {
    bpk_g: number;
    f_hz: number;
    nominal_mw_cm3: number;
    max_mw_cm3: number;
    source: string;
  }
  /** Core-loss reference points of a material: the datasheet point and the catalog comparison
   *  points (`core_loss_checks`, read defensively: user files may hold anything). */
  function lossPoints(m: Material): LossPoint[] {
    const more = (m as unknown as { core_loss_checks?: unknown }).core_loss_checks;
    const all: unknown[] = [m.core_loss_check, ...(Array.isArray(more) ? more : [])];
    return all.filter((x): x is LossPoint => {
      const o = x as LossPoint | null;
      return !!o && typeof o === 'object' && [o.bpk_g, o.f_hz, o.nominal_mw_cm3].every((v) => typeof v === 'number' && Number.isFinite(v));
    });
  }
  function lossFormula(model: string): string {
    if (model === 'micrometals') return 'P = f / (a/B³ + b/B^2.3 + c/B^1.65) + d·B²·f²';
    if (model === 'steinmetz') return 'P = k·f^α·B^β';
    return `Model '${model}'`;
  }
</script>

{#snippet swatch(f: CoreFinish | null, size: 'sm' | 'lg' = 'sm')}
  <span
    class="sw {size}"
    class:plain={!f}
    style:--b={f?.body}
    style:--f={f?.face}
    title={f?.label ?? ''}
    aria-hidden="true"
  ></span>
{/snippet}

{#snippet codeSwatches(m: Material)}
  <!-- One swatch per colour of the code: body first, top face second; Clear is drawn open. -->
  {@const names = String(m.color_code ?? '').split('/').map((s) => s.trim()).filter(Boolean)}
  <span class="codes">
    {#each names.slice(0, 2) as name, i}
      {@const col = paintColor(name)}
      {@const clear = name.toLowerCase() === 'clear'}
      <span
        class="chipsw"
        class:clear
        class:plain={!col && !clear}
        style:background={col ?? undefined}
        title="{name}, {i === 0 ? 'body' : 'top face'}"
      ></span>
    {/each}
    <span>{matFinish(m).label}</span>
  </span>
{/snippet}

<div class="lib">
  <div class="ltop">
    <div class="seg" role="group" aria-label="Library view">
      <button aria-pressed={ui.view === 'parts'} class:on={ui.view === 'parts'} onclick={() => (ui.view = 'parts')}>
        Parts <span class="n">{cores.length}</span>
      </button>
      <button aria-pressed={ui.view === 'materials'} class:on={ui.view === 'materials'} onclick={() => (ui.view = 'materials')}>
        Materials <span class="n">{mats.length}</span>
      </button>
    </div>
    {#if app.lib?.errors.length}
      <span class="err small">{app.lib.errors.length === 1 ? 'One data file' : `${app.lib.errors.length} data files`} could not be read. The Data tab lists the errors.</span>
    {/if}
  </div>

  {#if !app.lib}
    <p class="muted">Loading the library…</p>
  {:else if ui.view === 'parts'}
    <div class="box filters">
      <div class="frow">
        <label class="q">
          <span class="vh">Search part or material</span>
          <svg class="glass" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8" />
            <path d="M16 16l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
          <input type="text" bind:value={ui.q} placeholder="Part or material: T90, 90-26, mix 52, yellow" spellcheck="false" autocomplete="off" />
        </label>
        <label class="nf" title="Nominal outer diameter">
          <span>OD max</span>
          <input
            type="text"
            inputmode="decimal"
            placeholder="any"
            bind:value={ui.odMax}
            class:bad={odMax === null}
            aria-invalid={odMax === null}
            aria-label="OD max in mm"
            spellcheck="false"
            autocomplete="off"
          />
          <i>mm</i>
        </label>
        <div class="nf" role="group" aria-label="AL range" title={alSwapped ? 'AL min is above AL max: no part can match' : 'Nominal AL range'}>
          <span aria-hidden="true">AL</span>
          <input
            type="text"
            inputmode="decimal"
            placeholder="min"
            bind:value={ui.alMin}
            class:bad={alMin === null || alSwapped}
            aria-invalid={alMin === null || alSwapped}
            aria-label="AL min in nH/N²"
            spellcheck="false"
            autocomplete="off"
          />
          <span class="dash" aria-hidden="true">to</span>
          <input
            type="text"
            inputmode="decimal"
            placeholder="max"
            bind:value={ui.alMax}
            class:bad={alMax === null || alSwapped}
            aria-invalid={alMax === null || alSwapped}
            aria-label="AL max in nH/N²"
            spellcheck="false"
            autocomplete="off"
          />
          <i>nH/N²</i>
        </div>
        <span class="count" aria-live="polite">{filtersOn ? `${view.length} of ${cores.length} parts` : `${cores.length} parts`}</span>
        {#if filtersOn}<button class="ghost" onclick={clearFilters}>Clear filters</button>{/if}
        <button class="ghost" onclick={exportCsv} disabled={!view.length} title="Export the parts in the table as CSV">CSV</button>
      </div>
      <div class="chips" role="group" aria-label="Materials">
        <button class="chipbtn" class:on={!ui.mats.length} aria-pressed={!ui.mats.length} onclick={() => (ui.mats = [])}>All</button>
        {#each mats as m (m.id)}
          {@const f = matFinish(m)}
          <button
            class="chipbtn"
            class:on={ui.mats.includes(m.id)}
            aria-pressed={ui.mats.includes(m.id)}
            onclick={() => toggleMat(m.id)}
            title="{m.name} · µi {fx(m.mu_i, 0)} · {f.label} · {partsOf.get(m.id) ?? 0} parts"
          >
            {@render swatch(f)}-{m.id}
          </button>
        {/each}
      </div>
    </div>

    <div class="split">
      <div class="box tablebox">
        <div class="scroll" bind:this={scroller}>
          <table class="parts">
            <thead>
              <tr>
                <th class="l" aria-sort={ariaSort('part')}><button class="th" onclick={() => sortBy('part')}>Part{ui.sort === 'part' ? (ui.asc ? ' ↑' : ' ↓') : ''}</button></th>
                <th class="l" aria-sort={ariaSort('material')}><button class="th" onclick={() => sortBy('material')}>Material{ui.sort === 'material' ? (ui.asc ? ' ↑' : ' ↓') : ''}</button></th>
                <th class="c"><span class="th plain">Colour</span></th>
                {#each NUM_COLS as col (col.key)}
                  <th aria-sort={ariaSort(col.key)} title={col.title}>
                    <button class="th" onclick={() => sortBy(col.key)}>{col.label} <small>{col.unit}</small>{ui.sort === col.key ? (ui.asc ? ' ↑' : ' ↓') : ''}</button>
                  </th>
                {/each}
              </tr>
            </thead>
            <tbody>
              {#each view as c (c.id)}
                {@const m = matById.get(c.material)}
                <!-- Row click is a mouse shortcut; the part button is the keyboard path (arrow keys move). -->
                <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
                <tr data-id={c.id} class:sel={c.id === selId} class:cur={c.id === app.coreId} onclick={() => select(c.id)}>
                  <td class="l part">
                    <button class="pick" tabindex={c.id === focusId ? 0 : -1} aria-current={c.id === selId ? 'true' : undefined} onclick={() => select(c.id)} onkeydown={onRowKey}>{c.id}</button>
                    {#if c.id === app.coreId}<span class="use" title="Part of the working design">in use</span>{/if}
                  </td>
                  <td class="l mat">{m?.name ?? `-${c.material}`}</td>
                  <td class="c">{@render swatch(partFinish(c))}</td>
                  {#each NUM_COLS as col (col.key)}<td>{col.fmt(c)}</td>{/each}
                </tr>
              {/each}
            </tbody>
          </table>
          {#if !cores.length}
            <div class="none"><p>The library has no core parts. The Data tab lists the data files and their errors.</p></div>
          {:else if !view.length}
            <div class="none">
              <p>{alSwapped ? 'AL min is above AL max, so no part can match.' : 'No part matches the filters.'}</p>
              <button class="ghost" onclick={clearFilters}>Clear filters</button>
            </div>
          {/if}
        </div>
      </div>

      <section class="detail" aria-label="Selected part">
        {#if sel}
          <div class="box dhead">
            <div class="dtitle">
              {@render swatch(selFinish, 'lg')}
              <h2>{sel.id}</h2>
              {#if inUse}<span class="chip accent">In use</span>{/if}
              {#if !selListed}<span class="muted small" title="The part does not pass the filters of the table">Not in the filtered list</span>{/if}
              <div class="acts">
                <button onclick={() => addCompare(sel)} disabled={inCompare} title={inCompare ? 'Already in the comparison list with this stack and turns' : `Add ${variantName(sel)} to the comparison list`}>
                  {inCompare ? 'In compare' : 'Add to compare'}
                </button>
                <button class="primary" onclick={() => useCore(sel)} title={inUse ? 'Open the overview of the working design' : `Make ${sel.id} the core of the working design`}>
                  {inUse ? 'Open the overview' : 'Use this core'}
                </button>
              </div>
            </div>
            <p class="dsub">
              {#if selMat}
                <button class="link" onclick={() => showMaterial(selMat.id)} title="Show the material card">{selMat.name}</button>
                · µi {fx(selMat.mu_i, 0)} · {selFinish?.label}
              {:else}
                Material -{sel.material} is not in the library.
              {/if}
            </p>
          </div>

          <div class="figwrap" bind:clientWidth={figW}>
            <Figure
              title="Core preview, {sel.id}"
              draw={drawSel}
              note="Wound with the working stack, turns and wire: {app.stack > 1 ? `${app.stack}× stack, ` : ''}N {app.turns}, {app.wire.strands} × {wireMm(app.wire.diameter_mm)} mm."
            />
            {#if layoutQ.error}<p class="err small">{layoutQ.error}</p>{/if}
          </div>

          <div class="box">
            <div class="bhead">
              <h3>With the current winding and converter</h3>
              {#if lossQ.data && !lossQ.error}
                <span class="verdict" class:ok={!failing.length} class:bad={failing.length > 0} title={failing.map((c) => c.label).join(', ')}>
                  {failing.length ? `${failing.length} of ${nChecks} checks fail` : `All ${nChecks} checks pass`}
                </span>
              {/if}
            </div>
            {#if lossQ.error}
              <p class="err small">{lossQ.error}</p>
            {:else if tiles.length}
              <div class="tiles" class:stale={lossQ.busy}>
                {#each tiles as t (t.id)}
                  <div class="tile {t.state}" title={t.title}>
                    <span class="tk">{t.k}</span>
                    <span class="tv">{t.v}{#if t.u}<i>{t.u}</i>{/if}</span>
                    <span class="ts">{t.sub}</span>
                  </div>
                {/each}
              </div>
            {:else}
              <p class="muted small">Computing…</p>
            {/if}
          </div>

          <div class="box">
            <h3>Data</h3>
            <dl class="kv">
              <dt>Shape</dt><dd>{sel.shape || '-'}</dd>
              <dt>Size, nominal</dt><dd>{fx(sel.od_mm, 2)} × {fx(sel.id_mm, 2)} × {fx(sel.ht_mm, 2)} mm <span class="muted">(OD × ID × HT)</span></dd>
              <dt>Coated limits</dt>
              <dd>OD ≤ {opt(sel.od_max_coated_mm)} · ID ≥ {opt(sel.id_min_coated_mm)} · HT ≤ {opt(sel.ht_max_coated_mm)} mm</dd>
              <dt>Tolerance</dt><dd>{tolText(sel)} <span class="muted">(OD / ID / HT)</span></dd>
              <dt>AL</dt><dd>{fx(sel.al_nh, 1)} nH/N² {alTol(sel, selMat)}</dd>
              <dt>le · Ae · Ve</dt><dd>{fx(sel.le_cm, 2)} cm · {sig(sel.ae_cm2, 3)} cm² · {sig(sel.ve_cm3, 3)} cm³</dd>
              <dt>WA · SA · MLT</dt><dd>{opt(sel.wa_cm2, 3)} cm² · {fx(sel.sa_cm2, 2)} cm² · {fx(sel.mlt_cm, 2)} cm</dd>
              <dt>Mass</dt><dd>{finite(sel.mass_g) === null ? 'Not listed' : `${fx(sel.mass_g, 1)} g`}</dd>
            </dl>
          </div>

          {#if wt}
            <div class="box">
              <div class="bhead">
                <h3>Winding table</h3>
                {#if wtNear >= 0}<span class="muted small">Marked: closest to the working wire, {wireMm(app.wire.diameter_mm)} mm</span>{/if}
              </div>
              <div class="wtscroll">
                <table class="wt">
                  <thead>
                    <tr>
                      {#if wt.awg.length}<th>AWG</th>{/if}
                      <th>d <small>mm</small></th>
                      <th>Single layer <small>turns</small></th>
                      <th>Full winding <small>turns</small></th>
                      {#if wt.rSingle.length}<th>Rdc single <small>Ω</small></th>{/if}
                      {#if wt.rFull.length}<th>Rdc full <small>Ω</small></th>{/if}
                    </tr>
                  </thead>
                  <tbody>
                    {#each wt.d as d, i}
                      <tr class:near={i === wtNear}>
                        {#if wt.awg.length}<td>{fx(wt.awg[i], 0)}</td>{/if}
                        <td>{fx(d, 3)}</td>
                        <td>{fx(wt.single[i], 0)}</td>
                        <td>{fx(wt.full[i], 0)}</td>
                        {#if wt.rSingle.length}<td>{sig(wt.rSingle[i], 3)}</td>{/if}
                        {#if wt.rFull.length}<td>{sig(wt.rFull[i], 3)}</td>{/if}
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
              {#if wt.source}<p class="src">{wt.source}</p>{/if}
            </div>
          {/if}

          <div class="box">
            <h3>Sources</h3>
            {#if Object.keys(sel.sources ?? {}).length}
              <dl class="kv src">
                {#each Object.entries(sel.sources) as [k, v] (k)}<dt>{prettyKey(k)}</dt><dd>{v}</dd>{/each}
              </dl>
            {:else}
              <p class="muted small">No sources listed for this part.</p>
            {/if}
            {#if selMat}
              <p class="muted small more">Material models and their sources: <button class="link" onclick={() => showMaterial(selMat.id)}>{selMat.name}</button>.</p>
            {/if}
          </div>
        {:else}
          <div class="box empty"><p class="muted">Select a part in the table.</p></div>
        {/if}
      </section>
    </div>
  {:else}
    <div class="mgrid">
      {#each mats as m (m.id)}
        {@const n = partsOf.get(m.id) ?? 0}
        <article class="box mcard" id="mat-{slug(m.id)}" class:cur={m.id === app.material?.id}>
          <header class="mhead">
            {@render swatch(matFinish(m), 'lg')}
            <h3>{m.name}</h3>
            {#if m.id === app.material?.id}<span class="chip accent">In use</span>{/if}
            <span class="mu">µi {fx(m.mu_i, 0)}</span>
          </header>
          <p class="meta">
            {@render codeSwatches(m)}
            <span>{m.vendor || 'Vendor not listed'}</span>
            <span>AL tolerance {m.al_tolerance_pct > 0 ? `±${fx(m.al_tolerance_pct, 0)} %` : 'not listed'}</span>
          </p>
          {#if m.description}<p class="desc">{m.description}</p>{/if}

          <h4>DC bias {m.dc_bias.length === 1 ? 'fit' : 'fits'} <span class="unit">H in Oe</span></h4>
          {#each m.dc_bias as fit, i (i)}
            <div class="model" title={fit.label}>
              <div class="mrow"><b>{fit.id}</b><code>{biasFormula(fit.model)}</code></div>
              <div class="co">{#each coefs(fit) as [k, v] (k)}<span><i>{k}</i> {v}</span>{/each}</div>
              {#if fit.source}<p class="src">{fit.source}</p>{/if}
            </div>
          {/each}
          {#if m.dc_bias_check}
            <p class="pt">
              Reference point: {fx(m.dc_bias_check.nominal_pct, 1)} % at {fx(m.dc_bias_check.h_oe, 0)} Oe{m.dc_bias_check.min_pct != null ? `, minimum ${fx(m.dc_bias_check.min_pct, 1)} %` : ''}
              {#if m.dc_bias_check.source}<span class="psrc">{m.dc_bias_check.source}</span>{/if}
            </p>
          {/if}

          <h4>Core loss <span class="unit">P in mW/cm³, B peak in G, f in Hz</span></h4>
          <div class="model">
            <code>{lossFormula(m.core_loss.model)}</code>
            <div class="co">{#each coefs(m.core_loss) as [k, v] (k)}<span><i>{k}</i> {v}</span>{/each}</div>
            {#if m.core_loss.source}<p class="src">{m.core_loss.source}</p>{/if}
          </div>
          {#each lossPoints(m) as pt, i (i)}
            <p class="pt">
              Reference point: {fx(pt.nominal_mw_cm3, 0)} mW/cm³ at {fx(pt.bpk_g, 0)} G, {fx(pt.f_hz / 1000, 0)} kHz{pt.max_mw_cm3 > 0 ? `, maximum ${fx(pt.max_mw_cm3, 0)} mW/cm³` : ''}
              {#if pt.source}<span class="psrc">{pt.source}</span>{/if}
            </p>
          {/each}

          <h4>Temperature rise <span class="unit">ΔT in °C, P in mW, SA in cm²</span></h4>
          <div class="model">
            <code>ΔT = {m.thermal?.factor === 1 ? '' : `${coef(m.thermal?.factor)}·`}(P/SA)^{coef(m.thermal?.exponent)}</code>
            {#if m.thermal?.source}<p class="src">{m.thermal.source}</p>{/if}
          </div>

          <div class="mfoot">
            <button class="ghost" onclick={() => showParts(m.id)} disabled={!n}>{n === 1 ? 'Show 1 part' : `Show ${n} parts`}</button>
          </div>
        </article>
      {/each}
    </div>
    <p class="muted small foot">
      Colour codes as listed in the Micrometals catalog: the first colour is drawn on the body and the second on the top face, by
      convention. T14, T16 and T20 cores are Parylene C coated and carry no colour code.
    </p>
  {/if}
</div>

<style>
  .lib {
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  /* Not `.top`: app.css styles the masthead with that global class. */
  .ltop {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
  }
  .seg {
    display: inline-flex;
    background: var(--input);
    border-radius: var(--r-btn);
    padding: 3px;
    gap: 2px;
  }
  .seg button {
    border: 0;
    background: transparent;
    color: var(--muted);
    padding: 5px 14px;
    font-size: 12.5px;
  }
  .seg button.on {
    background: var(--panel);
    color: var(--fg);
    box-shadow: 0 0 0 1px var(--line-strong);
  }
  .n {
    font: 11px var(--mono);
    color: var(--muted);
    margin-left: 4px;
  }
  .small {
    font-size: 11.5px;
  }
  .err {
    color: var(--bad);
  }
  .vh {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* Filter bar */
  .filters {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .frow {
    display: flex;
    align-items: center;
    gap: 10px 18px;
    flex-wrap: wrap;
  }
  .q {
    position: relative;
    flex: 1 1 260px;
    max-width: 420px;
    display: flex;
  }
  .q input {
    width: 100%;
    padding-left: 30px;
  }
  .q input::placeholder,
  .nf input::placeholder {
    color: var(--muted);
    opacity: 0.8;
  }
  .glass {
    position: absolute;
    left: 10px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--muted);
    pointer-events: none;
  }
  .nf {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    color: var(--fg-2);
    white-space: nowrap;
  }
  .nf input {
    width: 64px;
    font-family: var(--mono);
    text-align: right;
  }
  .nf input.bad {
    border-color: var(--bad);
  }
  .nf i,
  .dash {
    font-style: normal;
    font: 11px var(--mono);
    color: var(--muted);
  }
  .dash {
    font-family: var(--sans);
  }
  .count {
    margin-left: auto;
    font: 12px var(--mono);
    color: var(--muted);
    white-space: nowrap;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chipbtn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 11px 3px 8px;
    font: 500 12px var(--mono);
    background: transparent;
    color: var(--muted);
  }
  .chipbtn.on {
    background: var(--accent-quiet);
    color: var(--accent-ink);
    border-color: transparent;
  }

  /* Swatches: body colour and top-face colour of the catalog code, split on the diagonal. */
  .sw {
    display: inline-block;
    flex: 0 0 auto;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 1px solid var(--line-strong);
    background: linear-gradient(135deg, var(--b) 0 55%, var(--f) 55% 100%);
    vertical-align: middle;
  }
  .sw.lg {
    width: 18px;
    height: 18px;
  }
  .sw.plain {
    background: var(--input);
  }
  .codes {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .chipsw {
    display: inline-block;
    width: 12px;
    height: 12px;
    border-radius: 3px;
    border: 1px solid var(--line-strong);
  }
  .chipsw.clear {
    border-style: dashed;
  }
  .chipsw.plain {
    background: var(--input);
  }

  /* Table and detail: side by side on wide main areas, stacked below. */
  .split {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
    align-items: start;
  }
  .tablebox {
    padding: 6px 8px;
    min-width: 0;
  }
  .scroll {
    overflow: auto;
    max-height: min(60vh, 640px);
    min-height: 240px;
    position: relative;
  }
  @container (min-width: 1180px) {
    .split {
      grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
    }
    /* The table stays in view while the detail column scrolls. */
    .tablebox {
      position: sticky;
      top: 10px;
    }
    .scroll {
      max-height: max(360px, calc(100vh - 300px));
    }
  }
  table {
    border-collapse: collapse;
    width: 100%;
    font: 12px var(--mono);
  }
  th {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--panel);
    border-bottom: 1px solid var(--line);
    padding: 0;
    white-space: nowrap;
    text-align: right;
  }
  th.l {
    text-align: left;
  }
  th.c {
    text-align: center;
  }
  .th {
    background: transparent;
    border: 0;
    border-radius: 0;
    color: var(--muted);
    font: 500 11.5px var(--sans);
    padding: 7px 7px;
    width: 100%;
    text-align: inherit;
    white-space: nowrap;
  }
  .th.plain {
    display: block;
  }
  .th small {
    font: 10.5px var(--mono);
    color: var(--muted);
    opacity: 0.85;
  }
  th[aria-sort='ascending'] .th,
  th[aria-sort='descending'] .th {
    color: var(--accent-ink);
  }
  td {
    text-align: right;
    padding: 3px 7px;
    border-bottom: 1px solid var(--line-2);
    white-space: nowrap;
    color: var(--fg);
  }
  td.l {
    text-align: left;
  }
  td.c {
    text-align: center;
  }
  td.mat {
    font-family: var(--sans);
    color: var(--fg-2);
  }
  .parts tbody tr {
    cursor: pointer;
  }
  .parts tbody tr:hover td {
    background: var(--hover);
  }
  .parts tbody tr.sel td {
    background: var(--hl);
  }
  .parts tbody tr.sel td.part {
    box-shadow: inset 2px 0 0 var(--accent-ink);
  }
  .pick {
    background: transparent;
    border: 0;
    border-radius: var(--r-row);
    padding: 2px 4px;
    margin-left: -4px;
    font: 500 12px var(--mono);
    color: var(--fg);
  }
  tr.cur .pick {
    color: var(--accent-ink);
  }
  .use {
    margin-left: 6px;
    font: 10.5px var(--sans);
    color: var(--accent-ink);
  }
  .none {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 18px 10px;
    color: var(--muted);
    font-size: 12.5px;
  }
  .none p {
    margin: 0;
  }

  /* Detail panel */
  .detail {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  .dhead {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .dtitle {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .dtitle h2 {
    margin: 0;
    font: 600 18px var(--mono);
    letter-spacing: -0.01em;
  }
  .acts {
    margin-left: auto;
    display: flex;
    gap: 6px;
  }
  .dsub {
    margin: 0;
    font-size: 12.5px;
    color: var(--fg-2);
  }
  .link {
    background: transparent;
    border: 0;
    padding: 0;
    border-radius: 3px;
    font: inherit;
    color: var(--accent-ink);
    text-decoration: underline;
    text-decoration-color: color-mix(in srgb, var(--accent-ink) 40%, transparent);
    text-underline-offset: 2px;
  }
  .link:hover {
    text-decoration-color: var(--accent-ink);
  }
  .figwrap {
    min-width: 0;
  }
  .box h3,
  .bhead h3 {
    margin: 0 0 8px;
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  .bhead {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .verdict {
    font-size: 12px;
    font-weight: 500;
  }
  .verdict.ok {
    color: var(--ok);
  }
  .verdict.bad {
    color: var(--bad);
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
    gap: 6px;
    transition: opacity 120ms ease-out;
  }
  .tiles.stale {
    opacity: 0.55;
  }
  .tile {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 6px 9px;
    border-radius: var(--r-field);
    background: var(--input);
    min-width: 0;
  }
  .tile.ok {
    box-shadow: inset 2px 0 0 var(--ok);
  }
  .tile.bad {
    box-shadow: inset 2px 0 0 var(--bad);
  }
  .tk {
    font-size: 11px;
    color: var(--muted);
  }
  .tv {
    font: 500 15px var(--mono);
    color: var(--fg);
  }
  .tile.bad .tv {
    color: var(--bad);
  }
  .tv i {
    font: normal 11px var(--mono);
    color: var(--muted);
    margin-left: 4px;
  }
  .ts {
    font: 10.5px var(--mono);
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .kv {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 5px 16px;
    margin: 0;
    font-size: 12.5px;
  }
  .kv dt {
    color: var(--fg-2);
  }
  .kv dd {
    margin: 0;
    font: 12.5px var(--mono);
    overflow-wrap: anywhere;
  }
  .kv dd .muted {
    font-family: var(--sans);
    font-size: 11.5px;
  }
  .kv.src dd {
    font: 11.5px/1.45 var(--sans);
    color: var(--muted);
  }
  .more {
    margin: 10px 0 0;
  }
  .wtscroll {
    overflow-x: auto;
  }
  table.wt {
    width: auto;
    min-width: 60%;
  }
  table.wt th {
    position: static;
    font: 500 11.5px var(--sans);
    color: var(--muted);
    padding: 4px 8px;
  }
  table.wt th small {
    font: 10.5px var(--mono);
  }
  table.wt td {
    padding: 3px 8px;
  }
  table.wt tr.near td {
    background: var(--hl);
    color: var(--accent-ink);
  }
  .src {
    margin: 6px 0 0;
    font-size: 11.5px;
    line-height: 1.45;
    color: var(--muted);
  }
  .empty {
    padding: 28px 16px;
    text-align: center;
  }

  /* Materials */
  .mgrid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(380px, 1fr));
    gap: 12px;
    align-items: start;
  }
  .mcard {
    display: flex;
    flex-direction: column;
    gap: 6px;
    scroll-margin-top: 12px;
  }
  .mcard.cur {
    border-color: color-mix(in srgb, var(--accent-ink) 45%, var(--line));
  }
  .mhead {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .mhead h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    letter-spacing: 0;
    color: var(--fg);
  }
  .mu {
    margin-left: auto;
    font: 500 13px var(--mono);
    color: var(--fg-2);
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 14px;
    margin: 0;
    font-size: 12px;
    color: var(--fg-2);
  }
  .desc {
    margin: 0;
    font-size: 12.5px;
    color: var(--fg-2);
    line-height: 1.45;
  }
  h4 {
    margin: 8px 0 0;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--fg);
  }
  h4 .unit {
    font-weight: 400;
    color: var(--muted);
    margin-left: 6px;
  }
  .model {
    padding: 6px 9px;
    border-radius: var(--r-field);
    background: var(--input);
  }
  .model + .model {
    margin-top: 4px;
  }
  .mrow {
    display: flex;
    align-items: baseline;
    gap: 10px;
    flex-wrap: wrap;
  }
  .mrow b {
    font: 500 11.5px var(--mono);
    color: var(--accent-ink);
  }
  code {
    font: 12px var(--mono);
    color: var(--fg);
  }
  .co {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 14px;
    margin-top: 3px;
    font: 11.5px var(--mono);
    color: var(--fg-2);
  }
  .co i {
    font-style: italic;
    color: var(--muted);
  }
  .model .src {
    margin-top: 4px;
  }
  .pt {
    margin: 2px 0 0;
    font-size: 11.5px;
    color: var(--fg-2);
  }
  .psrc {
    display: block;
    color: var(--muted);
    line-height: 1.45;
  }
  .mfoot {
    display: flex;
    justify-content: flex-end;
    margin-top: 6px;
  }
  .foot {
    margin: 0;
  }
</style>
