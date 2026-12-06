<script lang="ts">
  // Overview: the start tab. One screen that answers "is this inductor OK and what does it look
  // like": the project card, the verdict, key figures against their limits, the to-scale core
  // drawing, the power stage with the switch states of one operating point, its iL / vL waveform
  // and DC-bias excursion, and the utilisation of every acceptance check.
  // Every number comes from the engine (live.losses and live.layout, kept current by App.svelte,
  // plus the `waveform` and `mu_curves` queries below). This file only selects, formats, compares
  // values with their limits for display and lays out.
  import { untrack } from 'svelte';
  import { app, useCall, type PointKey } from '../lib/state.svelte';
  import { live, verdict } from '../lib/live.svelte';
  import type { At, Check, Mode, ModeEnvelope, MuCurve, OperatingPoint, Solution, Waveform } from '../lib/types';
  import { fx, milli, sig, wholeTurns, within } from '../lib/format';
  import { paletteFor, type Palette } from '../lib/chart';
  import { drawCore } from '../lib/draw/core';
  import { drawSchematic } from '../lib/draw/schematic';
  import { FIT_H_MAX_OE, biasOption, curvesInUseFirst, waveformCsv, waveformOption } from '../lib/draw/waveform';
  import type { Drawing } from '../lib/draw/svg';
  import { saveProject } from '../lib/project';
  import { exportReport } from '../lib/report';
  import { notify } from '../lib/notify.svelte';
  import Figure from '../components/Figure.svelte';
  import Chart from '../components/Chart.svelte';

  // ---- Formatting (presentation only) ------------------------------------------------------------

  /** Input-style number: up to 4 significant digits without trailing zeros (10, 16.8, 0.45). */
  function val(v: number | null | undefined): string {
    const s = sig(v, 4);
    const x = Number(s);
    return Number.isFinite(x) ? String(x) : s;
  }

  /** "Vin 10 V, Vout 30 V" for an envelope location; empty when the location is unknown. */
  function where(a: At | OperatingPoint | null | undefined): string {
    return a && Number.isFinite(a.vin) && Number.isFinite(a.vout) ? `Vin ${val(a.vin)} V, Vout ${val(a.vout)} V` : '';
  }

  /** Power in mW as [number, unit]: mW below 1 W, W above. */
  function power(mw: number | null | undefined): [string, string] {
    if (mw === null || mw === undefined || !Number.isFinite(mw)) return ['-', 'mW'];
    return Math.abs(mw) >= 1000 ? [sig(mw / 1000, 3), 'W'] : [sig(mw, 3), 'mW'];
  }

  function capital(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  /** Lower-case first letter for use inside a sentence; symbols and acronyms stay ("K", "OCP"). */
  function lowerFirst(s: string): string {
    return /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
  }

  const TOPO_NAME = { fsbb: 'four-switch buck-boost', buck: 'buck', boost: 'boost' } as const;
  const TOPO_SHORT = { fsbb: 'FSBB', buck: 'Buck', boost: 'Boost' } as const;

  /** Engine error for display: a WebAssembly trap only says "unreachable" (a panic inside the
   *  engine), which means nothing to the user; any other message is shown as it is. */
  function engineMsg(e: string): string {
    return /^(RuntimeError:\s*)?unreachable\b/i.test(e.trim()) ? 'Internal engine error: the engine stopped on this input.' : e;
  }

  // ---- Live results ------------------------------------------------------------------------------

  type Tone = 'ok' | 'bad' | 'none';
  const toneOf = (c: Check | undefined): Tone => (c ? (c.pass ? 'ok' : 'bad') : 'none');
  const worstTone = (ts: Tone[]): Tone => (ts.includes('bad') ? 'bad' : ts.includes('ok') ? 'ok' : 'none');

  const L = $derived(live.losses);
  const lay = $derived(live.layout);
  /** Results on screen belong to an earlier input: the engine failed on the current one. */
  const stale = $derived(!!live.error && !!L);
  const topo = $derived(app.conv.topology);
  /** Modes of the topology (FSBB runs both). */
  const modes = $derived<Mode[]>(topo === 'fsbb' ? ['buck', 'boost'] : [topo]);
  const checks = $derived(new Map<string, Check>((L?.checks ?? []).map((c): [string, Check] => [c.id, c])));
  const part = $derived(`${app.stack > 1 ? `${app.stack}× ` : ''}${app.core?.id ?? app.coreId}`);
  /** The engine uses the measured AL only when it is above 0 (else the catalog AL of the stack). */
  const alMeasured = $derived(app.alOverrideOn && app.alOverride > 0);

  interface Worst {
    at: At;
    mode: Mode;
  }
  /** Highest (or lowest) value of an envelope quantity over the modes of the topology. JSON has no
   *  infinity: the engine sends an infinite value (a point without a steady state) as null. For
   *  the highest value that is +inf, so that mode is the worst; a lowest value skips it. */
  function worstOf(pick: (e: ModeEnvelope) => At, lowest = false): Worst | null {
    let best: Worst | null = null;
    for (const m of modes) {
      const e = L?.envelope[m];
      if (!e) continue;
      const a0 = pick(e);
      if (!a0) continue;
      const a = a0.value === null && !lowest ? { ...a0, value: Infinity } : a0;
      if (!Number.isFinite(a.value) && (lowest || a.value !== Infinity)) continue;
      if (!best || (lowest ? a.value < best.at.value : a.value > best.at.value)) best = { at: a, mode: m };
    }
    return best;
  }

  /** A check value as the engine meant it. Null (no JSON infinity) is +inf for an upper limit (a
   *  rise without a steady state, a current without a solution) and no value for a minimum. */
  function checkValue(c: Check): number {
    if (c.value !== null) return c.value;
    return c.rule === 'le' || c.rule === 'lt' ? Infinity : NaN;
  }

  // ---- Operating point shown by the schematic and the charts --------------------------------------

  interface PointDef {
    key: PointKey;
    label: string;
    /** Mode of a reference point; null for the custom point. */
    mode: Mode | null;
  }
  const POINTS: PointDef[] = [
    { key: 'buck_ripple', label: 'Buck worst ripple', mode: 'buck' },
    { key: 'boost_current', label: 'Boost highest current', mode: 'boost' },
    { key: 'boost_ripple', label: 'Boost worst ripple', mode: 'boost' },
    { key: 'custom', label: 'Custom point', mode: null },
  ];

  /** Reference points of the topology that run in their own mode (an FSBB range without boost
   *  operation has no boost points); the custom point is always offered. */
  const points = $derived(
    POINTS.filter((d) => {
      if (d.mode === null) return true;
      if (topo !== 'fsbb' && topo !== d.mode) return false;
      const s = L?.[d.key];
      return !s || (s.valid && s.mode === d.mode);
    }),
  );
  /** The chosen point, or the first one available when the topology does not have it. */
  const pt = $derived<PointKey>(points.some((d) => d.key === app.overviewPoint) ? app.overviewPoint : (points[0]?.key ?? 'custom'));
  const ptDef = $derived(POINTS.find((d) => d.key === pt) ?? POINTS[3]);
  const sol = $derived<Solution | null>(L ? L[pt] : null);
  const op = $derived.by((): OperatingPoint | null => {
    if (pt === 'custom') return app.op;
    return L ? L.reference[pt] : null;
  });
  /** The values of the point: every losses result brings new reference-point objects with the
   *  same values, which must not run the waveform query again. */
  const opKey = $derived(op ? `${op.vin}|${op.vout}|${op.iout}` : '');

  let segEls: HTMLButtonElement[] = $state([]);
  function segKey(e: KeyboardEvent, i: number) {
    const count = points.length;
    let j = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % count;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + count) % count;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = count - 1;
    if (j < 0) return;
    e.preventDefault();
    app.overviewPoint = points[j].key;
    segEls[j]?.focus();
  }

  // Waveform of the chosen point and the DC-bias curves of the material.
  const wfQ = useCall<Waveform>(() => {
    const d = app.design;
    const o = opKey ? untrack(() => op) : null;
    return d && o ? { cmd: 'waveform', args: { design: d, converter: app.conv, op: o, opts: app.opts } } : null;
  }, 60);
  const wf = $derived(wfQ.data);
  /** A waveform with a finite ripple (an inductance or switching frequency of zero gives none). */
  const wfFinite = $derived(!!wf && wf.t_us.length > 1 && Number.isFinite(wf.ipk) && Number.isFinite(wf.ivalley));
  const wfOk = $derived(!!wf && wf.valid && wfFinite && !wfQ.error);

  // H range of the curves: 1 Oe to the end of the catalog graphs (FIT_H_MAX_OE), widened by whole
  // decades when the excursion lies outside (the curves only depend on the material, so they rarely
  // reload).
  const hLo = $derived.by(() => {
    const v = wf && wf.valid ? wf.valley.h_oe : NaN;
    return v > 0 && v < 1 ? Math.max(1e-3, Math.pow(10, Math.floor(Math.log10(v)))) : 1;
  });
  const hHi = $derived.by(() => {
    const v = wf && wf.valid ? wf.peak.h_oe : NaN;
    return Number.isFinite(v) && v > FIT_H_MAX_OE ? Math.min(1e6, Math.pow(10, Math.ceil(Math.log10(v)))) : FIT_H_MAX_OE;
  });
  const hasDesign = $derived(app.design !== null);
  const muQ = useCall<MuCurve[]>(() => {
    const material = app.material;
    const lo = hLo;
    const hi = hHi;
    if (!material || !hasDesign) return null;
    const d = untrack(() => app.design);
    return d ? { cmd: 'mu_curves', args: { design: d, h_min: lo, h_max: hi, n: Math.round(100 * Math.log10(hi / lo)) + 1 } } : null;
  }, 60);
  const curves = $derived(muQ.data && muQ.data.length ? curvesInUseFirst(muQ.data, app.biasFit) : null);
  const biasOk = $derived(wfOk && !!curves && !muQ.error);

  const pointName = $derived(lowerFirst(ptDef.label));
  const waveTitle = $derived(`iL and vL, ${pointName}`);
  const biasTitle = $derived(`DC-bias excursion, ${pointName}`);
  const WAVE_NOTE = 'Ideal CCM waveform of the operating-point solution (L at Ipk), not a time-domain simulation.';
  const BIAS_NOTE = 'Valley, average and peak current of the ripple on the %µ curve of the fit in use; the band is the excursion over one period.';
  const CH = 300;

  function buildWave(p: Palette, t: boolean) {
    return wf && wf.valid ? waveformOption(p, wf, t) : null;
  }
  function buildBias(p: Palette, t: boolean) {
    return wf && wf.valid && curves ? biasOption(p, curves, wf, app.conv.mu_min_pct, t) : null;
  }
  function waveCsv() {
    return wf && wf.valid ? waveformCsv(wf) : null;
  }

  /** Why a chart of the point is empty. */
  const chartMsg = $derived.by((): { text: string; bad: boolean } => {
    if (wfQ.error) return { text: `The engine could not build the waveform. ${engineMsg(wfQ.error)}`, bad: true };
    if (!op && live.error) return { text: 'No operating point: the engine could not evaluate this input.', bad: false };
    if (wf && !wf.valid) return { text: `No waveform: the point is outside the ${TOPO_NAME[topo]} range.`, bad: false };
    if (wf && !wfFinite) return { text: 'No waveform: the engine returned no finite ripple current for this input.', bad: false };
    if (wf && wf.valid && muQ.error) return { text: `The engine could not build the DC-bias curves. ${engineMsg(muQ.error)}`, bad: true };
    return { text: 'Computing…', bad: false };
  });

  /** Text for a point outside the topology. */
  function outsideText(o: OperatingPoint): string {
    const at = `Vin ${val(o.vin)} V, Vout ${val(o.vout)} V`;
    const why = topo === 'buck' ? ': Vin must be above Vout' : topo === 'boost' ? ': Vin must be below Vout' : '';
    return `${ptDef.label} (${at}) is outside the ${TOPO_NAME[topo]} range${why}. Change it in the sidebar under Custom point.`;
  }

  interface Fact {
    k: string;
    v: string;
    bad?: boolean;
    title?: string;
  }
  /** Values of the chosen point; the ones beyond an acceptance limit are marked. */
  const facts = $derived.by((): Fact[] => {
    const s = sol;
    if (!s || !s.valid) return [];
    const c = app.conv;
    const [pc, pcu] = [power(s.p_core_mw), power(s.p_cu_mw)];
    const limited = s.iout < s.op.iout * (1 - 1e-6);
    return [
      { k: 'Mode', v: capital(s.mode) },
      { k: 'Vin → Vout', v: `${val(s.op.vin)} → ${val(s.op.vout)} V` },
      { k: limited ? 'Iout (power limit)' : 'Iout', v: `${val(s.iout)} A` },
      { k: 'D', v: fx(s.duty, 3) },
      { k: 'IL', v: `${sig(s.il, 3)} A` },
      { k: 'ΔI p-p', v: `${sig(s.di, 3)} A` },
      // A value the engine sends as null (infinite: no solution, no steady state) is never within a limit.
      { k: 'Ipk', v: `${sig(s.ipk, 3)} A`, bad: !(Number.isFinite(s.ipk) && s.ipk < c.ocp_a), title: `OCP ${val(c.ocp_a)} A` },
      { k: 'Leff', v: `${sig(s.l_uh, 3)} µH` },
      { k: '%µ at Ipk', v: `${fx(s.mu_pct, 1)} %`, bad: !within(c.mu_min_pct, s.mu_pct), title: `Minimum ${val(c.mu_min_pct)} %` },
      { k: 'Bpk', v: `${sig(s.bpk_g, 3)} G` },
      { k: 'P core', v: `${pc[0]} ${pc[1]}` },
      { k: 'P copper', v: `${pcu[0]} ${pcu[1]}` },
      {
        k: 'ΔT',
        v: `${fx(s.dt_c, 1)} °C`,
        bad: !(Number.isFinite(s.dt_c) && within(s.dt_c, c.dt_max_c)),
        title: Number.isFinite(s.dt_c) ? `Limit ${val(c.dt_max_c)} °C` : `No steady state in the model: the rise has no finite value. Limit ${val(c.dt_max_c)} °C`,
      },
      {
        k: 'T core',
        v: `${fx(s.t_core_c, 1)} °C`,
        title: `Ambient ${val(c.t_amb_c)} °C + rise. Copper at ${fx(s.cu_temp_c, 1)} °C: Rdc ${sig(milli(s.rdc_ohm), 3)} mΩ.`,
      },
      { k: 'J', v: `${fx(s.j_a_mm2, 2)} A/mm²`, bad: !(Number.isFinite(s.j_a_mm2) && within(s.j_a_mm2, c.j_max_a_mm2)), title: `Limit ${val(c.j_max_a_mm2)} A/mm²` },
    ];
  });

  // ---- Drawings ------------------------------------------------------------------------------------

  // The core drawing keeps its text at the palette size: it is drawn at the width it is shown at
  // (in 8 px steps, so a scrollbar or a resize by a few pixels does not redraw it).
  let coreBoxW = $state(0);
  const coreW = $derived(coreBoxW > 60 ? Math.max(320, Math.floor((coreBoxW - 26) / 8) * 8) : 0);

  const coreCaption = $derived.by((): string[] => {
    if (!L) return [];
    const s = L.custom;
    const w = L.winding;
    return [
      `L0 ${sig(s.l0_uh, 3)} µH`,
      `AL ${sig(s.al_nh, 3)} nH/N²${alMeasured ? ' measured' : ''}`,
      `Rdc ${sig(milli(w.rdc_ohm), 3)} mΩ at ${val(w.rdc_temp_c)} °C`,
      `MLT ${fx(w.mlt_cm, 2)} cm`,
      `Wire length ${sig(w.length_m, 3)} m`,
      `Window fill ${fx(w.window_fill_pct, 1)} %`,
    ];
  });

  function drawCoreFig(p: Palette): Drawing | null {
    const layout = lay;
    const core = app.core;
    const material = app.material;
    if (!layout || !core || !material) return null;
    // On screen at the shown width; exported files at the default width of the drawing.
    const onScreen = p === paletteFor(app.theme);
    return drawCore({ core, material, layout, stack: layout.stack, caption: coreCaption }, p, onScreen && coreW ? { width: coreW } : {});
  }

  const inductorText = $derived(
    `${part} · N ${app.turns}${sol && sol.valid && Number.isFinite(sol.l_uh) ? ` · Leff ${sig(sol.l_uh, 3)} µH` : ''}`,
  );

  function drawSch(p: Palette): Drawing {
    return drawSchematic(
      {
        topology: topo,
        // Switch states only with a result: without one the mode of the point is not known.
        mode: sol ? sol.mode : null,
        op: sol ? sol.op : op,
        solution: sol,
        inductor: inductorText,
        title: ptDef.label,
        fsw_hz: app.conv.fsw_hz,
      },
      p,
    );
  }

  // ---- Acceptance checks: margins and verdict ------------------------------------------------------

  /** Bars run from 0 to 150 % of the limit; the 100 % line sits at two thirds. */
  const SCALE = 1.5;
  const CHECK_LABEL: Record<string, string> = {
    k_buck: 'Ripple ratio K, buck',
    k_boost: 'Ripple ratio K, boost',
    ipk_ocp: 'Peak current below OCP',
    mu_min: '%µ at peak current',
    dt: 'Temperature rise',
    j: 'Current density',
    fit_inner: 'Passes vs single layer (info)',
    fit_full: 'Passes vs full winding',
    t_core: 'Core temperature (info)',
    core_cu: 'Core / copper loss (info)',
  };
  const UNIT: Record<string, string> = { C: '°C', 'A/mm2': 'A/mm²' };

  function checkNum(c: Check, v: number): string {
    switch (c.id) {
      case 'k_buck':
      case 'k_boost':
        return fx(v, 3);
      case 'mu_min':
      case 'dt':
      case 't_core':
        return fx(v, 1);
      case 'core_cu':
        return fx(v, 2);
      case 'j':
        return fx(v, 2);
      case 'fit_inner':
      case 'fit_full':
        return fx(v, 0);
      default:
        return sig(v, 3);
    }
  }

  /** Value as a share of its limit: value / limit, limit / value for a minimum (rule "ge"). None
   *  for an information row: its threshold is no limit (and a ratio of Celsius values means nothing). */
  function utilisation(c: Check): number | null {
    if (c.rule === 'info' || !Number.isFinite(c.limit) || !(c.limit > 0)) return null;
    const v = checkValue(c);
    // No value: a failing check sorts first; an infinite value is infinitely over its limit.
    if (Number.isNaN(v)) return c.pass ? null : Infinity;
    if (c.rule === 'ge') return v > 0 ? c.limit / v : Infinity;
    return v / c.limit;
  }

  interface Margin {
    id: string;
    label: string;
    value: string;
    limit: string;
    pct: string;
    u: number | null;
    pass: boolean;
    info: boolean;
    title: string;
    /** Remark of an information row that reached its threshold. */
    note: string;
  }

  /** Limit column of an information row: what its threshold means. */
  function infoLimit(c: Check, unit: string): string {
    if (!Number.isFinite(c.limit)) return '-';
    switch (c.id) {
      case 'fit_inner':
        return `${checkNum(c, c.limit)} per layer`;
      case 't_core':
        return `aging ${val(c.limit)} ${unit}`;
      case 'core_cu':
        return `≤ ${val(c.limit)} advised`;
      default:
        return `${val(c.limit)}${unit ? ` ${unit}` : ''}`;
    }
  }

  const margins = $derived.by((): Margin[] => {
    const rows = (L?.checks ?? []).map((c): Margin => {
      const unit = UNIT[c.unit] ?? c.unit;
      const u = utilisation(c);
      const info = c.rule === 'info';
      const rel = c.rule === 'ge' ? '≥' : c.rule === 'lt' ? '<' : '≤';
      const sp = unit ? ` ${unit}` : '';
      return {
        id: c.id,
        label: CHECK_LABEL[c.id] ?? c.label,
        value: `${checkNum(c, checkValue(c))}${sp}`,
        limit: info ? infoLimit(c, unit) : `${rel} ${val(c.limit)}${sp}`,
        pct: u === null ? '-' : Number.isFinite(u) ? `${fx(u * 100, 0)} %` : 'inf',
        u,
        pass: c.pass,
        info,
        // an empty envelope has no location ("Vin NaN V, Vout NaN V")
        title: `${c.label}${c.at && !c.at.includes('NaN') ? ` · ${c.at}` : ''}${c.note ? `
${c.note}` : ''}`,
        note: c.note ?? '',
      };
    });
    // Information rows last, the rest by utilisation, the tightest first.
    return rows.sort((a, b) => Number(a.info) - Number(b.info) || (b.u ?? -1) - (a.u ?? -1));
  });

  /** Placeholder rows while the first result is computed: the checks of the topology (K per mode,
   *  Ipk, %µ, ΔT, J), the core temperature and core / copper loss rows of the materials with an
   *  aging threshold (all built-in ones), and the two winding rows (most cores have the table). */
  const skeletonRows = $derived(Array.from({ length: modes.length + 8 }, (_, i) => i));

  const v = $derived(verdict());
  const failing = $derived(margins.filter((m) => !m.info && !m.pass));
  /** Remarks of the checks (aging, core loss above copper loss, a rise without a steady state). */
  const marginNotes = $derived(margins.filter((m) => m.note));
  /** Passes the engine could not place in the core hole. */
  const leftover = $derived(lay && !lay.fits_inside ? Math.max(0, lay.passes - lay.layers.reduce((a, l) => a + l.used, 0)) : 0);
  const verdictTone = $derived<Tone>(live.error ? 'bad' : !v ? 'none' : v.failed > 0 || leftover > 0 ? 'bad' : 'ok');

  /** Rows the verdict card always has room for, so the cards below do not move when checks start
   *  or stop failing while values are typed. */
  const VERDICT_ROWS = 3;
  const V_SKELETON = Array.from({ length: VERDICT_ROWS }, (_, i) => i);
  interface VRow {
    id: string;
    label: string;
    value: string;
    limit: string;
    pct: string;
    bad: boolean;
    title: string;
    /** One text across the value, limit and share columns. */
    wide: boolean;
  }
  /** Verdict rows: a winding that does not fit and every failing check (the worst first), at most
   *  four rows with the rest summed up in the last one; with every check passing, the three
   *  tightest margins. */
  const verdictRows = $derived.by((): VRow[] => {
    if (live.error || !v) return [];
    const rows: VRow[] = [];
    if (leftover > 0) {
      rows.push({
        id: 'leftover',
        label: 'Winding inside the core',
        value: `${leftover} ${leftover === 1 ? 'pass' : 'passes'} left over`,
        limit: '',
        pct: '',
        bad: true,
        title: 'Passes (turns × strands) the layer-by-layer build could not place in the core hole',
        wide: true,
      });
    }
    const src = failing.length ? failing : leftover > 0 ? [] : margins.filter((m) => !m.info && m.u !== null).slice(0, VERDICT_ROWS);
    for (const m of src) rows.push({ id: m.id, label: m.label, value: m.value, limit: m.limit, pct: m.pct, bad: !m.pass, title: m.title, wide: false });
    if (rows.length <= VERDICT_ROWS + 1) return rows;
    const rest = rows.slice(VERDICT_ROWS);
    return [
      ...rows.slice(0, VERDICT_ROWS),
      {
        id: 'more',
        label: `${rest.length} more failing ${rest.length === 1 ? 'check' : 'checks'}`,
        value: '',
        limit: '',
        pct: '',
        bad: true,
        title: rest.map((r) => `${r.label}: ${r.value}`).join('\n'),
        wide: true,
      },
    ];
  });

  // "Show all" in the verdict: brings the margins into view and moves the focus there.
  let marginsTitle = $state<HTMLElement>();
  function showMargins() {
    const el = marginsTitle;
    if (!el) return;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    el.focus({ preventScroll: true });
  }

  // A short busy indicator only when an update takes longer than a moment.
  let slow = $state(false);
  $effect(() => {
    if (!live.busy) {
      slow = false;
      return;
    }
    const t = setTimeout(() => (slow = true), 400);
    return () => clearTimeout(t);
  });

  // ---- Key figures ---------------------------------------------------------------------------------

  interface KRow {
    /** Row name in a two-row tile; empty for the single big value. */
    name: string;
    value: string;
    unit: string;
    note: string;
    tone: Tone;
    title?: string;
  }
  interface Kpi {
    key: string;
    title: string;
    rows: KRow[];
    sub: string[];
    tone: Tone;
    help: string;
  }
  const TILE_TITLES = [
    'Inductance L0',
    'Inductance at peak current',
    '%µ at peak current',
    'Ripple ratio K',
    'Peak current',
    'Losses and temperature rise',
    'Current density',
    'Winding',
  ];

  const kpis = $derived.by((): Kpi[] => {
    if (!L) return [];
    const s0 = L.custom;
    const conv = app.conv;
    const out: Kpi[] = [];
    const big = (value: string, unit: string, tone: Tone): KRow[] => [{ name: '', value, unit, note: '', tone }];

    // Inductance without bias and the AL it comes from.
    const tol = app.alTolPct;
    const tolText = tol ? `, ${tol > 0 ? '+' : '−'}${val(Math.abs(tol))} %` : '';
    out.push({
      key: 'l0',
      title: 'Inductance L0',
      rows: big(sig(s0.l0_uh, 3), 'µH', 'none'),
      sub: [`AL ${sig(s0.al_nh, 3)} nH/N², ${alMeasured ? 'measured' : 'catalog'}${tolText}`, `N ${app.turns} on ${part}`],
      tone: 'none',
      help: 'Zero-bias inductance L0 = AL·N² with the AL the engine uses: the catalog AL of the stack or the measured AL, with the AL tolerance.',
    });

    // Lowest inductance over the range: at the highest DC bias.
    const lm = worstOf((e) => e.l_min, true);
    const ipkAt = lm ? L.envelope[lm.mode]?.ipk_max : null;
    const sameAt = !!(lm && ipkAt && ipkAt.vin === lm.at.vin && ipkAt.vout === lm.at.vout);
    out.push({
      key: 'lmin',
      title: 'Inductance at peak current',
      rows: big(lm ? sig(lm.at.value, 3) : '-', 'µH', 'none'),
      sub: lm
        ? [`${fx((lm.at.value / s0.l0_uh) * 100, 0)} % of L0${sameAt && ipkAt ? ` at Ipk ${sig(ipkAt.value, 3)} A` : ''}`, `at ${where(lm.at)}`]
        : ['No operating points in the range'],
      tone: 'none',
      help: 'Lowest effective inductance over the operating range (worst-case peak current, lowest %µ).',
    });

    // %µ at the worst-case peak current against the minimum.
    const mc = checks.get('mu_min');
    const mw = worstOf((e) => e.mu_min, true);
    out.push({
      key: 'mu',
      title: '%µ at peak current',
      rows: big(mc ? fx(checkValue(mc), 1) : '-', '%', toneOf(mc)),
      sub: [`minimum ${val(mc?.limit ?? conv.mu_min_pct)} %`, mw ? `at ${where(mw.at)}` : 'No operating points in the range'],
      tone: toneOf(mc),
      help: 'Permeability left at the worst-case peak current, in % of the initial permeability, against the minimum in the acceptance limits.',
    });

    // Mode K of each mode of the topology against its limit.
    const kHelp =
      'Mode K (TPS55289): the largest ΔI over the whole mode divided by its largest IL. The limit is checked against mode K; point K = ΔI / IL is information only.';
    const kRows = modes.map((m): KRow => {
      const e = L.envelope[m];
      const ck = checks.get(m === 'buck' ? 'k_buck' : 'k_boost');
      const lim = ck?.limit ?? (m === 'buck' ? conv.k_buck_max : conv.k_boost_max);
      return {
        name: capital(m),
        value: e ? fx(e.k_mode, 3) : '-',
        unit: '',
        note: `limit ${val(lim)}`,
        tone: toneOf(ck),
        title: e ? `ΔI max at ${where(e.di_max)}; IL max at ${where(e.il_max)}` : `No ${m} operating points in the range`,
      };
    });
    if (kRows.length === 1) {
      const e = L.envelope[modes[0]];
      out.push({
        key: 'k',
        title: `Ripple ratio K, ${modes[0]}`,
        rows: big(kRows[0].value, '', kRows[0].tone),
        sub: [kRows[0].note, e ? `ΔI max at ${where(e.di_max)}` : (kRows[0].title ?? '')],
        tone: kRows[0].tone,
        help: kHelp,
      });
    } else {
      out.push({ key: 'k', title: 'Ripple ratio K', rows: kRows, sub: ['ΔI max / IL max of each mode'], tone: worstTone(kRows.map((r) => r.tone)), help: kHelp });
    }

    // Peak current against the over-current protection.
    const ic = checks.get('ipk_ocp');
    const iw = worstOf((e) => e.ipk_max);
    out.push({
      key: 'ipk',
      title: 'Peak current',
      rows: big(ic ? sig(checkValue(ic), 3) : iw ? sig(iw.at.value, 3) : '-', 'A', toneOf(ic)),
      sub: [`OCP ${val(ic?.limit ?? conv.ocp_a)} A`, iw ? `at ${where(iw.at)}` : 'No operating points in the range'],
      tone: toneOf(ic),
      help: 'Highest peak inductor current over the operating range; it must stay below the over-current protection threshold.',
    });

    // Total loss and temperature rise.
    const pw = worstOf((e) => e.p_total_max);
    const dc = checks.get('dt');
    const dw = worstOf((e) => e.dt_max);
    // An infinite worst case (no steady state at some point) shows as such, not as the finite mode.
    const [pv, pu] = pw?.at.value === Infinity ? ['inf', 'W'] : power(pw?.at.value);
    out.push({
      key: 'loss',
      title: 'Losses and temperature rise',
      rows: [
        { name: 'P total', value: pv, unit: pu, note: 'core + copper', tone: 'none' },
        { name: 'ΔT', value: dc ? fx(checkValue(dc), 1) : '-', unit: '°C', note: `limit ${val(dc?.limit ?? conv.dt_max_c)} °C`, tone: toneOf(dc) },
      ],
      sub: [dw ? `${dw.at.value === Infinity ? 'No steady state' : ''} at ${where(dw.at)}`.trim() : 'No operating points in the range'],
      tone: toneOf(dc),
      help: 'Highest total loss (core + copper, DC resistance) and temperature rise over the operating range.',
    });

    // Current density.
    // Worst case over the operating range of the topology, like the other checks.
    const jc = checks.get('j');
    const jw = worstOf((e) => e.j_max);
    const jAt = jw ? `at ${where(jw.at)}` : 'No operating points in the range';
    out.push({
      key: 'j',
      title: 'Current density',
      rows: big(jc ? fx(checkValue(jc), 2) : '-', 'A/mm²', toneOf(jc)),
      sub: [`limit ${val(jc?.limit ?? conv.j_max_a_mm2)} A/mm² · copper ${sig(L.winding.area_mm2, 3)} mm²`, jAt],
      tone: toneOf(jc),
      help: 'Highest RMS current (DC plus ripple) per copper cross-section of all strands over the operating range, at Iout max.',
    });

    // Winding build in the core hole.
    if (lay) {
      const nl = lay.layers.filter((l) => l.used > 0).length;
      const fc = checks.get('fit_full');
      const tone: Tone = !lay.fits_inside ? 'bad' : toneOf(fc);
      const full = lay.table_full_winding;
      const fitText = !lay.fits_inside
        ? `${leftover} ${leftover === 1 ? 'pass does' : 'passes do'} not fit`
        : full !== null && Number.isFinite(full)
          ? `${lay.within_full_winding === false ? 'over' : 'within'} the full winding of ${fx(wholeTurns(full), 0)}`
          : 'No catalog full-winding value';
      out.push({
        key: 'wind',
        title: 'Winding',
        rows: big(String(nl), nl === 1 ? 'layer' : 'layers', tone),
        sub: [`${lay.passes} passes · hole ${fx(lay.hole_mm, 1)} mm`, fitText],
        tone,
        help: 'Layer-by-layer build of all passes (turns × strands) inside the core hole, the clear hole that is left, and the catalog full-winding value for this wire.',
      });
    } else {
      out.push({ key: 'wind', title: 'Winding', rows: big('-', 'layers', 'none'), sub: ['Computing the layout…', ''], tone: 'none', help: '' });
    }
    return out;
  });

  // ---- Project card --------------------------------------------------------------------------------

  let notesEl = $state<HTMLTextAreaElement>();
  let notesW = $state(0);
  // The notes field is at least as tall as its text (measured at its natural size, so it can also
  // shrink) and fills the rest of the card when the verdict beside it is taller.
  $effect(() => {
    void app.notes;
    void notesW;
    const el = notesEl;
    if (!el) return;
    el.style.flexGrow = '0';
    el.style.minHeight = '0';
    el.style.height = 'auto';
    const h = el.scrollHeight + el.offsetHeight - el.clientHeight;
    el.style.height = '';
    el.style.flexGrow = '';
    el.style.minHeight = `${Math.max(58, h)}px`;
  });

  function nameBlur() {
    if (!app.projectName.trim()) app.projectName = 'Untitled';
  }

  /** The project file as [folder with its separator, file name]: when the line is too narrow, the
   *  folder is shortened first so the file name stays readable. */
  const pathParts = $derived.by((): [string, string] => {
    const p = app.filePath ?? '';
    const k = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
    return [p.slice(0, k + 1), p.slice(k + 1)];
  });

  async function doReport() {
    try {
      await exportReport();
    } catch (e) {
      notify(`Report export failed: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  }

  const designLine = $derived(
    `${part}${app.material ? `, ${app.material.name}` : ''} · N ${app.turns} · ${app.wire.strands} × ${val(app.wire.diameter_mm)} mm`,
  );
  const convLine = $derived(
    `${TOPO_SHORT[topo]} · Vin ${val(app.conv.vin_min)}–${val(app.conv.vin_max)} V · Vout ${val(app.conv.vout_min)}–${val(app.conv.vout_max)} V · ${val(app.conv.iout_max)} A · ${val(app.conv.fsw_hz / 1000)} kHz`,
  );
</script>

{#snippet tile(k: Kpi)}
  <div class="tile" class:ok={k.tone === 'ok'} class:bad={k.tone === 'bad'} class:stale role="group" aria-label={k.title} title={k.help}>
    <div class="t-head">
      <span class="t-title">{k.title}</span>
      {#if k.tone !== 'none'}<span class="t-state">{k.tone === 'ok' ? 'Pass' : 'Fail'}</span>{/if}
    </div>
    {#if k.rows.length === 1 && !k.rows[0].name}
      <div class="t-big" class:bad={k.rows[0].tone === 'bad'}>
        <span class="t-num">{k.rows[0].value}</span>{#if k.rows[0].unit}<span class="t-unit">{k.rows[0].unit}</span>{/if}
      </div>
    {:else}
      <div class="t-rows">
        {#each k.rows as r (r.name)}
          <div class="tr" class:bad={r.tone === 'bad'} title={r.title}>
            <span class="rn">{r.name}</span>
            <span class="rv">{r.value}{#if r.unit}<span class="ru">{r.unit}</span>{/if}</span>
            <span class="rl">{r.note}</span>
          </div>
        {/each}
      </div>
    {/if}
    {#each k.sub as s, i (i)}<div class="t-sub">{s}</div>{/each}
  </div>
{/snippet}

{#snippet skeletonTile(title: string, failed: boolean)}
  <div class="tile" aria-busy={!failed}>
    <div class="t-head"><span class="t-title">{title}</span></div>
    {#if failed}
      <div class="t-big"><span class="t-num none">-</span></div>
      <div class="t-sub">No result for this input</div>
      <div class="t-sub"></div>
    {:else}
      <div class="t-big"><span class="sk sk-num"></span></div>
      <div class="t-sub"><span class="sk sk-line"></span></div>
      <div class="t-sub"><span class="sk sk-line short"></span></div>
    {/if}
  </div>
{/snippet}

{#snippet chartBox(title: string, msg: string, bad: boolean, note: string)}
  <figure class="phc">
    <header><div class="cap">{title}</div></header>
    <div class="phc-body" style:height="{CH}px">
      <p class:err={bad}>{msg}</p>
    </div>
    <p class="note">{note}</p>
  </figure>
{/snippet}

<div class="ov">
  <div class="grid">
    <!-- Project -->
    <section class="box proj a-proj" aria-label="Project">
      <div class="proj-top">
        <input
          class="pname"
          type="text"
          bind:value={app.projectName}
          onblur={nameBlur}
          aria-label="Project name"
          placeholder="Untitled"
          spellcheck="false"
          autocomplete="off"
        />
        <div class="acts">
          <button class="ghost" onclick={() => void saveProject()} title="Save the project (Ctrl+S)">Save</button>
          <button class="ghost" onclick={doReport} title="Export the HTML design report (Ctrl+E)">Export report</button>
        </div>
      </div>
      <div class="meta">
        {#if app.filePath}
          <span class="path" title={app.filePath}><span class="p-dir">{pathParts[0]}</span><span class="p-file">{pathParts[1]}</span></span>
        {:else}
          <span class="path" title="The project has not been saved to a file yet">Not saved to a file</span>
        {/if}
        {#if app.dirty}<span class="dirty">Unsaved changes</span>{:else if app.filePath}<span class="saved">Saved</span>{/if}
      </div>
      <textarea
        class="notes"
        bind:this={notesEl}
        bind:value={app.notes}
        bind:clientWidth={notesW}
        rows="2"
        aria-label="Project notes"
        placeholder="Notes: purpose of the design, measured values, decisions. Saved in the project file and printed in the report."
      ></textarea>
    </section>

    <!-- Verdict -->
    <section class="box verdict a-verdict" class:ok={verdictTone === 'ok'} class:bad={verdictTone === 'bad'} aria-label="Verdict">
      <div class="v-head">
        <span class="v-icon" aria-hidden="true">
          {#if verdictTone === 'ok'}
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.3 4.3L19 7.2" /></svg>
          {:else if verdictTone === 'bad'}
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 6.5v7" /><path d="M12 17.6v.1" /></svg>
          {:else}
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 12h.1M12 12h.1M18 12h.1" /></svg>
          {/if}
        </span>
        <div class="v-text">
          <div class="v-title" role="status">
            {#if live.error}
              The engine could not evaluate this input
            {:else if !v}
              Evaluating the design…
            {:else if v.failed > 0}
              {v.failed} of {v.total} checks fail
            {:else if leftover > 0}
              The winding does not fit inside the core
            {:else}
              All {v.total} checks pass
            {/if}
          </div>
          <div class="v-sub">
            {#if live.error}
              <span class="err" title={live.error}>{engineMsg(live.error)}</span>{#if stale}<span> The results below belong to the last valid input.</span>{/if}
            {:else if !v}
              Losses, limits and the winding layout are computed over the whole operating range.
            {:else if v.failed > 0}
              Worst case over the whole operating range:
            {:else if leftover > 0}
              All {v.total} checks pass, but the layer-by-layer build runs out of room in the core hole.
            {:else}
              Worst case over the whole operating range. Tightest margins:
            {/if}
          </div>
        </div>
        <span class="v-busy" class:on={slow} aria-hidden={!slow}>Updating…</span>
      </div>

      <!-- Room for three rows in every state (loading, result, error), so the height stays put. -->
      {#if live.error}
        <div class="v-list" aria-hidden="true"></div>
      {:else if !v}
        <ul class="v-list" aria-hidden="true">
          {#each V_SKELETON as i (i)}
            <li><span class="vl-label"><span class="sk sk-line"></span></span><span class="vl-v vl-wide"><span class="sk sk-val"></span></span></li>
          {/each}
        </ul>
      {:else}
        <ul class="v-list">
          {#each verdictRows as r (r.id)}
            <li class:bad={r.bad} title={r.title}>
              <span class="vl-label">{r.label}</span>
              {#if r.id === 'more'}
                <span class="vl-wide vl-act"><button class="ghost" onclick={showMargins}>Show all</button></span>
              {:else if r.wide}
                <span class="vl-v vl-wide">{r.value}</span>
              {:else}
                <span class="vl-v">{r.value}</span>
                <span class="vl-l">{r.limit}</span>
                <span class="vl-p">{r.pct}</span>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}

      <div class="v-foot">
        <div class="v-design">
          <span title="Design">{designLine}</span>
          <span title="Converter">{convLine}</span>
        </div>
        <div class="acts">
          <button class="ghost" onclick={() => (app.tab = 'loss')} title="Open the loss and limit table">Losses and limits</button>
          <button class="ghost" onclick={() => (app.tab = 'point')} title="Open the operating points with every step">Operating points</button>
        </div>
      </div>
    </section>

    <!-- Key figures -->
    <section class="a-tiles" aria-label="Key figures">
      <div class="tiles">
        {#if kpis.length}
          {#each kpis as k (k.key)}{@render tile(k)}{/each}
        {:else}
          {#each TILE_TITLES as t (t)}{@render skeletonTile(t, !!live.error)}{/each}
        {/if}
      </div>
    </section>

    <!-- Core drawing and margins: one column beside the operating point on wide screens -->
    <div class="a-left">
      <div class="a-core" class:stale bind:clientWidth={coreBoxW}>
        {#if lay && app.core && app.material && coreW}
          <Figure title="Core and winding" draw={drawCoreFig} />
        {:else}
          <div class="phf">
            <header><div class="cap">Core and winding</div></header>
            <div class="phf-body"><p>{live.error && !lay ? 'No layout for this input.' : 'Computing the winding layout…'}</p></div>
          </div>
        {/if}
      </div>

      <!-- Margins -->
      <section class="box margins a-margins" class:stale aria-labelledby="ov-margins-title">
        <div class="m-head">
          <h2 id="ov-margins-title" class="box-title" tabindex="-1" bind:this={marginsTitle}>Margins</h2>
          <span class="m-hint">Worst case over the range as a share of each limit</span>
        </div>
        <!-- One grid for all rows (subgrid), so labels, bars and values line up. -->
        <div class="m-body">
          {#if margins.length || !live.error}
            <div class="mrow m-scale" aria-hidden="true">
              <span class="m-ticks"><i class="t0">0</i><i class="t1">100 %</i><i class="t2">150 %</i></span>
            </div>
          {/if}
          {#if margins.length}
            {#each margins as m (m.id)}
              <div class="mrow" class:bad={!m.pass} class:info={m.info} title={m.title}>
                <span class="m-label">{m.label}</span>
                <span
                  class="m-bar"
                  role="meter"
                  aria-label={m.label}
                  aria-valuemin={0}
                  aria-valuemax={SCALE * 100}
                  aria-valuenow={m.u === null ? 0 : Number.isFinite(m.u) ? Math.round(Math.min(m.u, SCALE) * 100) : SCALE * 100}
                  aria-valuetext="{m.value}, {m.pct} of the limit"
                >
                  <span class="m-fill" class:over={(m.u ?? 0) > SCALE} style:width="{(Math.min(m.u ?? 0, SCALE) / SCALE) * 100}%"></span>
                  <span class="m-mark"></span>
                </span>
                <span class="m-v">{m.value}</span>
                <span class="m-l">{m.limit}</span>
                <span class="m-p">{m.pct}</span>
              </div>
            {/each}
            {#each marginNotes as m (m.id)}
              <p class="m-note"><b>{m.label}:</b> {m.note}</p>
            {/each}
          {:else if live.error}
            <p class="m-empty">No margins: the engine could not evaluate this input.</p>
          {:else}
            {#each skeletonRows as i (i)}
              <div class="mrow" aria-hidden="true">
                <span class="m-label"><span class="sk sk-line"></span></span>
                <span class="m-bar"><span class="m-mark"></span></span>
                <span class="m-v m-sk"><span class="sk sk-val"></span></span>
              </div>
            {/each}
          {/if}
        </div>
      </section>
    </div>

    <!-- Operating point: schematic, waveform, DC-bias excursion -->
    <section class="a-op op" aria-label="Operating point">
      <div class="box op-head">
        <div class="op-top">
          <h2 class="box-title">Operating point</h2>
          <div class="seg" role="radiogroup" aria-label="Operating point shown">
            {#each points as d, i (d.key)}
              <button
                bind:this={segEls[i]}
                role="radio"
                aria-checked={pt === d.key}
                tabindex={pt === d.key ? 0 : -1}
                class:on={pt === d.key}
                onclick={() => (app.overviewPoint = d.key)}
                onkeydown={(e) => segKey(e, i)}>{d.label}</button
              >
            {/each}
          </div>
        </div>
        {#if sol && sol.valid}
          <dl class="facts" class:stale>
            {#each facts as f (f.k)}
              <div class:bad={f.bad} title={f.title}><dt>{f.k}</dt><dd>{f.v}</dd></div>
            {/each}
          </dl>
        {:else if sol}
          <p class="op-note">{outsideText(sol.op)}</p>
        {:else}
          <p class="op-note muted">{live.error ? 'No results for this input.' : 'Evaluating the operating point…'}</p>
        {/if}
      </div>

      <div class="a-sch" class:stale>
        <Figure title="Power stage, {pointName}" draw={drawSch} maxHeight={360} />
      </div>

      <div class="a-wave" class:stale>
        {#if wfOk}
          <Chart title={waveTitle} build={buildWave} csv={waveCsv} height={CH} note={WAVE_NOTE} />
        {:else}
          {@render chartBox(waveTitle, chartMsg.text, chartMsg.bad, WAVE_NOTE)}
        {/if}
      </div>

      <div class="a-bias" class:stale>
        {#if biasOk}
          <Chart title={biasTitle} build={buildBias} height={CH} note={BIAS_NOTE} />
        {:else}
          {@render chartBox(biasTitle, chartMsg.text, chartMsg.bad, BIAS_NOTE)}
        {/if}
      </div>
    </section>
  </div>
</div>

<style>
  /* ---- Layout. Container queries follow the width of the main area, not the window (the sidebar
     takes 330 px): one column below 860 px; project and verdict side by side from 860 px with the
     margins, the core drawing and the operating point below at full width; from 1440 px the core
     drawing and the margins in one column beside the operating point. */
  .ov {
    container: ov / inline-size;
  }
  .grid {
    display: grid;
    gap: 14px;
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: 'proj' 'verdict' 'tiles' 'margins' 'core' 'op';
    align-items: start;
  }
  .a-proj {
    grid-area: proj;
  }
  .a-verdict {
    grid-area: verdict;
  }
  .a-tiles {
    grid-area: tiles;
    min-width: 0;
  }
  .a-left {
    display: contents;
  }
  .a-core {
    grid-area: core;
    min-width: 0;
  }
  .a-margins {
    grid-area: margins;
  }
  .a-op {
    grid-area: op;
  }
  @container ov (min-width: 860px) {
    .grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-template-areas: 'proj verdict' 'tiles tiles' 'margins margins' 'core core' 'op op';
    }
    .a-proj,
    .a-verdict {
      align-self: stretch;
    }
  }
  @container ov (min-width: 1440px) {
    .grid {
      grid-template-areas: 'proj verdict' 'tiles tiles' 'left op';
    }
    .a-left {
      grid-area: left;
      display: flex;
      flex-direction: column;
      gap: 14px;
      min-width: 0;
    }
  }

  .stale {
    opacity: 0.55;
    transition: opacity 150ms ease-out;
  }

  /* ---- Project card ---- */
  .proj {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .proj-top {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .pname {
    flex: 1;
    min-width: 0;
    font: 600 18px/1.3 var(--sans);
    letter-spacing: -0.01em;
    color: var(--fg);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--r-field);
    padding: 3px 8px;
    margin-left: -9px;
  }
  .pname:hover {
    border-color: var(--line-strong);
  }
  .pname:focus {
    border-color: var(--accent-ink);
    background: var(--input);
  }
  .acts {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
    font-size: 11.5px;
  }
  .path {
    display: inline-flex;
    min-width: 0;
    font: 11.5px var(--mono);
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
  }
  /* The folder gives way first; the file name is cut only when it alone is too long. */
  .p-dir {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .p-file {
    flex: 0 0 auto;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dirty,
  .saved {
    flex: 0 0 auto;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .dirty {
    color: var(--accent-ink);
  }
  .dirty::before {
    content: '';
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: currentColor;
  }
  .saved {
    color: var(--muted);
  }
  .notes {
    display: block;
    flex: 1 0 auto;
    width: 100%;
    min-height: 58px;
    margin-top: 4px;
    resize: none;
    overflow: hidden;
    font: 12.5px/1.5 var(--sans);
    color: var(--fg);
    background: var(--input);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-field);
    padding: 7px 10px;
    outline: none;
  }
  .notes::placeholder {
    color: var(--muted);
  }
  .notes:hover {
    border-color: var(--control);
  }
  .notes:focus {
    border-color: var(--accent-ink);
  }

  /* ---- Verdict ---- */
  .verdict {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }
  .verdict.ok {
    border-color: color-mix(in srgb, var(--ok) 35%, var(--line));
  }
  .verdict.bad {
    border-color: color-mix(in srgb, var(--bad) 45%, var(--line));
  }
  .v-head {
    display: flex;
    align-items: flex-start;
    gap: 12px;
  }
  .v-icon {
    flex: 0 0 auto;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    color: var(--muted);
    background: var(--input);
  }
  .verdict.ok .v-icon {
    color: var(--ok);
    background: color-mix(in srgb, var(--ok) 15%, transparent);
  }
  .verdict.bad .v-icon {
    color: var(--bad);
    background: color-mix(in srgb, var(--bad) 15%, transparent);
  }
  .v-text {
    flex: 1;
    min-width: 0;
  }
  .v-title {
    font: 600 16px/1.35 var(--sans);
    color: var(--fg);
  }
  .verdict.ok .v-title {
    color: var(--ok);
  }
  .verdict.bad .v-title {
    color: var(--bad);
  }
  .v-sub {
    margin-top: 2px;
    font-size: 12.5px;
    color: var(--fg-2);
    overflow-wrap: anywhere;
  }
  .v-busy {
    flex: 0 0 auto;
    font-size: 11.5px;
    color: var(--muted);
    opacity: 0;
    transition: opacity 200ms ease-out;
  }
  .v-busy.on {
    opacity: 1;
  }
  /* Failing checks, or the tightest margins: label, value, limit, share of the limit. Rows are
     30 px (5 + 19 + 5 + 1 border); the list keeps room for three of them. */
  .v-list {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto auto;
    align-content: start;
    column-gap: 14px;
    min-height: 90px;
    max-width: 600px;
    margin: 0 0 0 46px;
    padding: 0;
    list-style: none;
  }
  .v-list li {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: subgrid;
    align-items: baseline;
    padding: 5px 0;
    line-height: 19px;
    border-top: 1px solid var(--line-2);
  }
  .vl-act {
    text-align: right;
  }
  .vl-act button {
    padding: 0 10px;
    line-height: 17px;
  }
  .vl-label {
    font-size: 12.5px;
    color: var(--fg-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .vl-v,
  .vl-l,
  .vl-p {
    font: 12px var(--mono);
    white-space: nowrap;
  }
  .vl-v,
  .vl-p {
    text-align: right;
  }
  .vl-v {
    color: var(--fg);
  }
  .vl-wide {
    grid-column: 2 / -1;
  }
  .vl-l {
    color: var(--muted);
  }
  .vl-p {
    min-width: 4.5ch;
    font-weight: 500;
    color: var(--fg-2);
  }
  .v-list li.bad .vl-v,
  .v-list li.bad .vl-p {
    color: var(--bad);
  }
  .v-foot {
    margin: auto 0 0 46px;
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 6px 12px;
    flex-wrap: wrap;
  }
  .v-design {
    display: flex;
    flex-direction: column;
    min-width: 0;
    font-size: 11.5px;
    color: var(--muted);
  }
  .v-design span {
    overflow-wrap: anywhere;
  }

  /* ---- Key figure tiles: 2 per row, 4 from 860 px, 8 in one row from 2000 px ---- */
  .tiles {
    display: grid;
    gap: 10px;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  @container ov (min-width: 860px) {
    .tiles {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
  }
  @container ov (min-width: 2000px) {
    .tiles {
      grid-template-columns: repeat(8, minmax(0, 1fr));
    }
  }
  .tile {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--r-box);
    padding: 10px 14px 11px;
    min-height: 116px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    box-shadow: inset 3px 0 0 transparent;
  }
  .tile.ok {
    box-shadow: inset 3px 0 0 var(--ok);
  }
  .tile.bad {
    box-shadow: inset 3px 0 0 var(--bad);
    border-color: color-mix(in srgb, var(--bad) 40%, var(--line));
  }
  .t-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }
  .t-title {
    font-size: 11.5px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .t-state {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font: 500 11px var(--sans);
  }
  .t-state::before {
    content: '';
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: currentColor;
  }
  .tile.ok .t-state {
    color: var(--ok);
  }
  .tile.bad .t-state {
    color: var(--bad);
  }
  .t-big {
    display: flex;
    align-items: baseline;
    gap: 5px;
    margin: 2px 0 3px;
    min-width: 0;
    white-space: nowrap;
  }
  .t-num {
    font: 500 24px/1.2 var(--mono);
    color: var(--fg);
    letter-spacing: -0.02em;
  }
  .t-big.bad .t-num {
    color: var(--bad);
  }
  .t-unit {
    font: 500 13px var(--sans);
    color: var(--muted);
  }
  .t-rows {
    display: grid;
    grid-template-columns: auto auto minmax(0, 1fr);
    column-gap: 10px;
    align-items: baseline;
    margin: 3px 0 2px;
  }
  .tr {
    display: contents;
  }
  .rn {
    font-size: 12px;
    color: var(--fg-2);
  }
  .rv {
    font: 500 18px/1.3 var(--mono);
    color: var(--fg);
    white-space: nowrap;
  }
  .tr.bad .rv {
    color: var(--bad);
  }
  .ru {
    font: 500 12px var(--sans);
    color: var(--muted);
    margin-left: 4px;
  }
  .rl {
    font: 11px var(--mono);
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .t-sub {
    font-size: 11.5px;
    line-height: 1.45;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-height: 1.45em;
  }

  /* ---- Skeletons ---- */
  .sk {
    display: inline-block;
    border-radius: 4px;
    background: var(--input);
    vertical-align: middle;
    animation: pulse 1.4s ease-in-out infinite;
  }
  .sk-num {
    width: 92px;
    height: 24px;
  }
  .sk-line {
    width: 80%;
    height: 9px;
  }
  .sk-line.short {
    width: 55%;
  }
  .sk-val {
    width: 120px;
    height: 9px;
  }
  @keyframes pulse {
    50% {
      opacity: 0.45;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .sk {
      animation: none;
    }
  }

  /* ---- Placeholders with the frame of Figure / Chart ---- */
  .phf,
  .phc {
    margin: 0;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--r-box);
    padding: 10px 12px 8px;
    min-width: 0;
  }
  .phf header,
  .phc header {
    display: flex;
    align-items: center;
    min-height: 23px;
    margin-bottom: 4px;
  }
  .cap {
    font-size: 12px;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  .phf-body {
    height: 520px;
    display: grid;
    place-items: center;
  }
  .phc-body {
    display: grid;
    place-items: center;
    padding: 0 24px;
    text-align: center;
  }
  .phf-body p,
  .phc-body p {
    margin: 0;
    font-size: 12.5px;
    color: var(--muted);
  }
  .phc-body p.err {
    color: var(--bad);
  }
  .note {
    margin: 4px 0 0;
    font-size: 11.5px;
    color: var(--muted);
  }

  /* ---- Margins ---- */
  .margins {
    container: mg / inline-size;
    min-width: 0;
  }
  .m-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 6px 12px;
    flex-wrap: wrap;
    margin-bottom: 4px;
  }
  .m-head .box-title {
    margin: 0;
    scroll-margin-top: 16px;
  }
  .m-hint {
    font-size: 11.5px;
    color: var(--muted);
  }
  /* Narrow box: label and values on one line, the bar under them. Wide box (600 px): label, bar
     and values on one line. Rows are subgrids of .m-body, so every column lines up. */
  .m-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto auto;
    column-gap: 12px;
  }
  .mrow {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: subgrid;
    row-gap: 6px;
    align-items: baseline;
    padding: 7px 0;
    border-top: 1px solid var(--line-2);
  }
  .m-label {
    grid-column: 1;
    grid-row: 1;
  }
  .m-v {
    grid-column: 2;
    grid-row: 1;
  }
  .m-l {
    grid-column: 3;
    grid-row: 1;
  }
  .m-p {
    grid-column: 4;
    grid-row: 1;
  }
  .m-bar {
    grid-column: 1 / -1;
    grid-row: 2;
    align-self: center;
  }
  .m-sk {
    grid-column: 2 / -1;
    text-align: right;
  }
  .m-scale {
    display: none;
  }
  @container mg (min-width: 600px) {
    .m-body {
      grid-template-columns: minmax(120px, max-content) minmax(120px, 1fr) minmax(9ch, auto) minmax(10ch, auto) minmax(5ch, auto);
      column-gap: 14px;
    }
    .mrow {
      padding: 6px 0;
    }
    .m-bar {
      grid-column: 2;
      grid-row: 1;
    }
    .m-v {
      grid-column: 3;
    }
    .m-l {
      grid-column: 4;
    }
    .m-p {
      grid-column: 5;
    }
    .m-sk {
      grid-column: 3 / -1;
    }
    .m-scale {
      display: grid;
      border-top: 0;
      padding: 0 0 2px;
    }
  }
  .m-label {
    font-size: 12.5px;
    color: var(--fg-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .m-bar {
    position: relative;
    display: block;
    height: 8px;
    border-radius: 4px;
    background: var(--input);
  }
  .m-fill {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    border-radius: 4px;
    background: var(--ok);
    transition: width 200ms ease-out;
  }
  .mrow.bad .m-fill {
    background: var(--bad);
  }
  .mrow.info .m-fill {
    background: var(--info);
    opacity: 0.75;
  }
  .m-fill.over::after {
    content: '';
    position: absolute;
    right: -7px;
    top: 50%;
    transform: translateY(-50%);
    border-left: 7px solid var(--bad);
    border-top: 6px solid transparent;
    border-bottom: 6px solid transparent;
  }
  .mrow.info .m-fill.over::after {
    border-left-color: var(--info);
  }
  .m-mark {
    position: absolute;
    left: calc(100% / 1.5 - 1px);
    top: -4px;
    bottom: -4px;
    width: 2px;
    border-radius: 1px;
    background: var(--fg-2);
  }
  .m-v,
  .m-l,
  .m-p {
    font: 12px var(--mono);
    white-space: nowrap;
  }
  .m-v {
    text-align: right;
    color: var(--fg);
  }
  .mrow.bad .m-v {
    color: var(--bad);
  }
  .m-l {
    color: var(--muted);
  }
  .m-p {
    text-align: right;
    font-weight: 500;
    color: var(--fg);
  }
  .mrow.bad .m-p {
    color: var(--bad);
  }
  .mrow.info .m-p {
    color: var(--muted);
    font-weight: 400;
  }
  .m-note {
    grid-column: 1 / -1;
    margin: 8px 0 0;
    padding: 6px 10px;
    border-left: 2px solid var(--info);
    font-size: 12px;
    line-height: 1.45;
    color: var(--fg-2);
  }
  .m-note b {
    font-weight: 500;
    color: var(--fg);
  }
  .m-ticks {
    grid-column: 2;
    position: relative;
    height: 14px;
    font: 10.5px var(--mono);
    color: var(--muted);
  }
  .m-ticks i {
    position: absolute;
    top: 0;
    font-style: normal;
    white-space: nowrap;
  }
  .m-ticks .t0 {
    left: 0;
  }
  .m-ticks .t1 {
    left: calc(100% / 1.5);
    transform: translateX(-50%);
  }
  .m-ticks .t2 {
    right: 0;
  }
  .m-empty {
    grid-column: 1 / -1;
    margin: 0;
    padding: 10px 0 4px;
    border-top: 1px solid var(--line-2);
    font-size: 12.5px;
    color: var(--muted);
  }

  /* ---- Operating point ---- */
  .op {
    display: grid;
    gap: 14px;
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: 'head' 'sch' 'wave' 'bias';
    min-width: 0;
  }
  @container ov (min-width: 860px) and (max-width: 1439.98px) {
    .op {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-template-areas: 'head head' 'sch sch' 'wave bias';
    }
  }
  @container ov (min-width: 2000px) {
    .op {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-template-areas: 'head head' 'sch sch' 'wave bias';
    }
  }
  .op-head {
    grid-area: head;
    min-width: 0;
  }
  .a-sch {
    grid-area: sch;
    min-width: 0;
  }
  .a-wave {
    grid-area: wave;
  }
  .a-bias {
    grid-area: bias;
  }
  /* Side by side, both chart frames take the height of the taller one (notes of different length). */
  .a-wave,
  .a-bias {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .a-wave > :global(*),
  .a-bias > :global(*) {
    flex: 1 0 auto;
  }
  .op-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px 14px;
    flex-wrap: wrap;
  }
  .op-top .box-title {
    margin: 0;
  }
  .seg {
    display: inline-flex;
    max-width: 100%;
    overflow-x: auto;
    background: var(--input);
    border-radius: var(--r-btn);
    padding: 3px;
    gap: 2px;
  }
  .seg button {
    flex: 0 0 auto;
    border: 0;
    background: transparent;
    color: var(--muted);
    padding: 5px 12px;
    font-size: 12px;
    white-space: nowrap;
  }
  .seg button:hover {
    color: var(--fg);
  }
  .seg button.on {
    background: var(--panel);
    color: var(--fg);
    box-shadow: 0 0 0 1px var(--line-strong);
  }
  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
    gap: 8px 14px;
    margin: 12px 0 2px;
  }
  .facts div {
    min-width: 0;
  }
  .facts dt {
    font-size: 11px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .facts dd {
    margin: 1px 0 0;
    font: 500 13px var(--mono);
    color: var(--fg);
    white-space: nowrap;
  }
  .facts .bad dd {
    color: var(--bad);
  }
  .op-note {
    margin: 12px 0 2px;
    font-size: 12.5px;
    color: var(--fg-2);
  }
</style>
