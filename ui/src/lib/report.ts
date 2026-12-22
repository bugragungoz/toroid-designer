// HTML design report of the working project: one self-contained, print-ready A4 document.
//
// Contents: title block; summary with the verdict, the key results and the acceptance checks;
// inductor design with the to-scale core drawing; converter with the switch states and the
// power-stage schematics; operating points; mode envelope; charts (L-I, iL / vL waveforms, DC-bias
// excursion); notes; method and limits; sources and the disclaimer. Every number comes from the
// engine (`losses`, `winding_layout`, `effective_core`, `li_curves`, `waveform`, `mu_curves`,
// `data_checks`) or from the project inputs; the code here only selects, formats and lays out.
//
// Self-contained: inline CSS and inline SVG (the drawings of ./draw and the ECharts charts, both on
// the report palette), no scripts and nothing to load (fonts, images, style sheets). Print: A4 with
// 14 mm margins, the project and the page number in the bottom margin, page breaks before the
// major sections, table rows and figures kept whole, black text on white.
//
// Escaping: markup is built with the `html` template tag, which escapes every interpolated value
// except markup built here (Html). The drawings escape their own text and ECharts escapes the chart
// text; the embedded SVG keeps no <style> element, classes or shared ids. Text in the style sheet
// (the page footer) is written with CSS escapes, so no data can end the string or the element.

import { app } from './state.svelte';
import { call, isTauri } from './api';
import { exportFile, openPath } from './export';
import { notify, toast } from './notify.svelte';
import { APP_VERSION } from './project';
import { milli, sig, wholeTurns } from './format';
import { lineOption, renderSvg, reportPalette, type Option, type Pt, type Ref } from './chart';
import { coreFinish, drawCore, paintColor, type CoreFinish } from './draw/core';
import { drawSchematic, switchStates, switchStateText, type SwitchInfo } from './draw/schematic';
import { FIT_H_MAX_OE, biasOption, curvesInUseFirst, waveformOption } from './draw/waveform';
import { esc } from './draw/svg';
import type {
  At,
  Check,
  Converter,
  DataCheck,
  Design,
  EffectiveCore,
  LiResult,
  LossSummary,
  Mode,
  ModeEnvelope,
  MuCurve,
  OperatingPoint,
  Solution,
  SolveOptions,
  Topology,
  Waveform,
  WindingLayout,
} from './types';

// ---------------------------------------------------------------------------------------------
// Public API

/** Inputs of a report: the project as it is when the report is made (plain data). */
export interface ReportSource {
  projectName: string;
  notes: string;
  /** Project file on disk; null when the project was never saved. */
  filePath: string | null;
  /** True when the inputs differ from the file. */
  dirty: boolean;
  design: Design;
  converter: Converter;
  /** Custom operating point. */
  op: OperatingPoint;
  opts: SolveOptions;
  /** App version and engine ('native' or 'WebAssembly') for the title block. */
  version: string;
  engine: string;
  /** Time of the report. */
  date: Date;
}

/** Engine transport: `call` of ./api (a test passes the WebAssembly engine directly). */
export type EngineCall = <T>(cmd: string, args: Record<string, unknown>) => Promise<T>;

/** The working project as a report source. Plain copies: the inputs may change while it is built. */
export function reportSource(): ReportSource {
  const design = app.design;
  if (!design) throw new Error('the core library is not loaded');
  const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  return {
    projectName: app.projectName,
    notes: app.notes,
    filePath: app.filePath,
    dirty: app.dirty,
    design: plain(design),
    converter: plain(app.conv),
    op: plain(app.op),
    opts: plain(app.opts),
    version: APP_VERSION,
    engine: isTauri ? 'native' : 'WebAssembly',
    date: new Date(),
  };
}

/** Builds the report of a source: engine queries, then one self-contained HTML document. */
export async function reportHtml(src: ReportSource, engine: EngineCall = call): Promise<string> {
  return render(await gather(src, engine));
}

/** Design report of the working project as one self-contained HTML file. */
export async function buildReportHtml(): Promise<string> {
  return reportHtml(reportSource());
}

let building = false;

/** Builds the design report, saves it (output folder or save dialog) and opens it. */
export async function exportReport(): Promise<void> {
  if (building) {
    notify('The design report is still being built');
    return;
  }
  building = true;
  try {
    notify('Building the design report…');
    const shown = toast.id;
    const text = await buildReportHtml();
    const path = await exportFile('design-report', 'html', text);
    if (!path) {
      // exportFile shows its own error; a cancelled save dialog stays silent (and takes the
      // building message away while it is still the one shown).
      if (toast.id === shown) toast.text = '';
      return;
    }
    notify(isTauri ? `Saved ${path}` : `Downloaded ${path}`);
    await openPath(path);
  } catch (e) {
    notify(`Design report failed: ${e instanceof Error ? e.message : String(e)}`, true);
  } finally {
    building = false;
  }
}

// ---------------------------------------------------------------------------------------------
// Markup

/** Markup built here; everything else interpolated into `html` is escaped. */
class Html {
  constructor(readonly s: string) {}
  toString(): string {
    return this.s;
  }
}

type Part = Html | string | number | null | undefined | false | readonly Part[];

function part(v: Part): string {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Html) return v.s;
  if (Array.isArray(v)) return v.map((x: Part) => part(x)).join('');
  return esc(v);
}

/** Template tag: the literal parts are markup, every interpolated value is escaped unless it is Html. */
function html(strings: TemplateStringsArray, ...vals: Part[]): Html {
  let s = strings[0];
  for (let i = 0; i < vals.length; i++) s += part(vals[i]) + strings[i + 1];
  return new Html(s);
}

/** Text inside a CSS string literal: every character outside a small safe set as a hex escape. */
function cssString(s: string): string {
  let out = '"';
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 63;
    if (cp < 0x20 || cp === 0x7f) continue;
    out += /[A-Za-z0-9 .,:;()_+-]/.test(ch) ? ch : `\\${cp.toString(16)} `;
  }
  return out + '"';
}

// ---------------------------------------------------------------------------------------------
// Formatting (presentation only)

const NONE = '–';
const NBSP = ' ';

function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Fixed decimals; a dash for a missing or non-finite value; no negative zero. */
function f(v: unknown, d: number): string {
  if (!finite(v)) return NONE;
  const s = v.toFixed(d);
  return /^-0(?:\.0+)?$/.test(s) ? s.slice(1) : s;
}

/** Input value: up to 4 significant digits without trailing zeros (12, 16.8, 0.25). */
function val(v: unknown): string {
  if (!finite(v)) return NONE;
  const s = sig(v, 4);
  const x = Number(s);
  return Number.isFinite(x) ? String(x) : s;
}

/** Value and unit with a no-break space; the dash alone for a missing value. */
function u(v: string, unit: string): string {
  return v === NONE || !unit ? v : `${v}${NBSP}${unit}`;
}

/** Wire size: 2 decimals, a third one only when it carries information (0.315). */
function mm(v: unknown): string {
  const s = f(v, 3);
  return /\.\d\d0$/.test(s) ? s.slice(0, -1) : s;
}

/** Percentage of a limit: whole per cent, one decimal close to 100 %. */
function pct(v: number): string {
  return u(v >= 99.5 && v < 100.5 ? f(v, 1) : f(v, 0), '%');
}

function signed(v: unknown, d: number): string {
  if (!finite(v)) return NONE;
  const s = f(Math.abs(v), d);
  return Number(s) === 0 ? s : `${v < 0 ? '−' : '+'}${s}`;
}

/** Model coefficient as stored: plain for ordinary magnitudes, else exponent notation (1.9e-13). */
function coef(v: number): string {
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e5 || a < 1e-3)) return v.toExponential().replace('e+', 'e');
  return String(+v.toPrecision(6));
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function two(n: number): string {
  return String(n).padStart(2, '0');
}

/** Local date and time with the UTC offset: 2026-12-04 14:32 (UTC+03:00). */
function stamp(d: Date): string {
  const off = -d.getTimezoneOffset();
  const tz = `UTC${off < 0 ? '-' : '+'}${two(Math.floor(Math.abs(off) / 60))}:${two(Math.abs(off) % 60)}`;
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())} (${tz})`;
}

/** Typography for the ASCII notation of the data files and the engine labels. */
function pretty(s: unknown): string {
  return String(s ?? '')
    .replace(/%mu\b/g, '%µ')
    .replace(/\bmu_i\b/g, 'µi')
    .replace(/\bmu0\b/g, 'µ0')
    .replace(/\bdI_max\b/g, 'ΔI max')
    .replace(/\bIL_max\b/g, 'IL max')
    .replace(/\bdT\b/g, 'ΔT')
    .replace(/\bsqrt\(/g, '√(')
    .replace(/\s?\*\s?/g, '·')
    .replace(/\+-/g, '±')
    .replace(/\^2(?![\d.])/g, '²')
    .replace(/\^3(?![\d.])/g, '³')
    .replace(/\b(cm|mm|N)2\b/g, '$1²')
    .replace(/\b(cm|mm)3\b/g, '$1³');
}

const UNITS: Record<string, string> = { C: '°C', 'A/mm2': 'A/mm²', 'mW/cm3': 'mW/cm³', cm3: 'cm³', cm2: 'cm²', 'nH/N2': 'nH/N²', ohm: 'Ω' };

function unitText(s: string): string {
  return UNITS[s] ?? pretty(s);
}

const TOPOLOGY: Record<Topology, string> = { fsbb: 'Four-switch buck-boost', buck: 'Synchronous buck', boost: 'Synchronous boost' };

function topologyName(t: Topology): string {
  return TOPOLOGY[t] ?? String(t);
}

function modeName(m: Mode | null | undefined): string {
  return m === 'buck' ? 'Buck' : m === 'boost' ? 'Boost' : NONE;
}

/** Stack and part: "2× T90-26". */
function partName(d: Design): string {
  return `${d.stack > 1 ? `${d.stack}× ` : ''}${d.core.id}`;
}

function wireText(d: Design): string {
  return `${Math.max(1, d.wire.strands)} × ${mm(d.wire.diameter_mm)} mm`;
}

/** Operating point as "Vin 10 V, Vout 30 V". */
function opText(op: { vin: number; vout: number } | null | undefined): string {
  return op ? `Vin ${val(op.vin)} V, Vout ${val(op.vout)} V` : NONE;
}

/** Name of a DC-bias fit: its label up to the formula ("Catalog fit"), else its id. */
function fitName(label: unknown, id: unknown): string {
  const head = String(label ?? '').split(':')[0].trim();
  return head || `${String(id ?? '')} fit`;
}

function fitFormula(label: unknown): string {
  const s = String(label ?? '');
  const i = s.indexOf(':');
  return i >= 0 ? pretty(s.slice(i + 1).trim()) : '';
}

/** A name inside a sentence: "Catalog fit" -> "catalog fit"; ids and acronyms stay ("T90-26 datasheet fit"). */
function lowerFirst(s: string): string {
  return /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}

const MODEL_FORM: Record<string, string> = {
  rational_sqrt: 'Rational, square root',
  inverse_power: 'Inverse power',
  micrometals: 'Micrometals formula',
  steinmetz: 'Steinmetz',
};

/** Readable name of a model id of the data files ("rational_sqrt" -> "Rational, square root"). */
function modelForm(id: unknown): string {
  const s = String(id ?? '').trim();
  return MODEL_FORM[s] ?? (s ? capital(s.replace(/_/g, ' ')) : NONE);
}

// ---------------------------------------------------------------------------------------------
// Data

const POINTS = [
  ['buck_ripple', 'Buck worst ripple'],
  ['boost_current', 'Boost highest current'],
  ['boost_ripple', 'Boost worst ripple'],
  ['custom', 'Custom point'],
] as const;
type PointKey = (typeof POINTS)[number][0];

/** Mode a reference point is defined for; null for the custom point (either mode). */
const POINT_MODE: Record<PointKey, Mode | null> = { buck_ripple: 'buck', boost_current: 'boost', boost_ripple: 'boost', custom: null };

/** Whether the converter can run an operating point at all, as the engine decides it: a buck
 *  converter needs Vin > Vout, a boost converter Vin < Vout, FSBB positive voltages. */
function canRun(topology: string, op: { vin: number; vout: number } | null | undefined): boolean {
  if (!op || !(op.vin > 0) || !(op.vout > 0)) return false;
  if (topology === 'buck') return op.vin > op.vout;
  if (topology === 'boost') return op.vin < op.vout;
  return true;
}

/** True when the converter runs the point: a valid solution and, for a reference point, in its own
 *  mode (a buck converter, or a range without boost operation, runs the boost points in buck mode). */
function runs(L: LossSummary, k: PointKey): boolean {
  const s = L[k] as Solution | undefined;
  const m = POINT_MODE[k];
  return !!s && s.valid && (m === null || s.mode === m);
}

/** Worst value over the modes and where it occurs. */
interface Worst extends At {
  mode: Mode;
}

/** Waveform of a reference point (only the points the topology runs). */
interface Wave {
  key: 'boost_current' | 'buck_ripple';
  name: string;
  sol: Solution;
  w: Waveform;
}

interface ReportData {
  src: ReportSource;
  L: LossSummary;
  layout: WindingLayout;
  ec: EffectiveCore;
  dataChecks: DataCheck[];
  li: LiResult | null;
  /** Current range of the L-I chart [A]: max(OCP, 1.2 x Ipk max) rounded up to a whole step. */
  iMax: number;
  /** Highest peak current over the modes and the inductance there (same operating point). */
  ipk: Worst | null;
  lAtIpk: number | null;
  waves: Wave[];
  mu: MuCurve[];
  /** Highest H of the excursions drawn and the end of the DC-bias curves [Oe]. */
  hTop: number;
  hMax: number;
}

function modesOf(L: LossSummary): ModeEnvelope[] {
  return [L.envelope?.buck, L.envelope?.boost].filter((e): e is ModeEnvelope => !!e);
}

function worst(es: ModeEnvelope[], pick: (e: ModeEnvelope) => At | null | undefined, how: 'max' | 'min'): Worst | null {
  let best: Worst | null = null;
  for (const e of es) {
    const a = pick(e);
    if (!a || !finite(a.value)) continue;
    if (!best || (how === 'max' ? a.value > best.value : a.value < best.value)) best = { ...a, mode: e.mode };
  }
  return best;
}

/** "boost, Vin 10 V, Vout 30 V" */
function whereText(a: Worst | null): string {
  return a ? `${a.mode}, ${opText(a)}` : NONE;
}

/** 1, 2, 2.5 or 5 x 10^k, the smallest one not below x. */
function niceStep(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(x)));
  const m = x / e;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * e;
}

function niceCeil(x: number): number {
  const step = niceStep(x / 6);
  return Math.ceil(x / step - 1e-9) * step;
}

async function gather(src: ReportSource, engine: EngineCall): Promise<ReportData> {
  const { design, converter, op, opts } = src;
  const [L, layout, ec, dataChecks] = await Promise.all([
    engine<LossSummary>('losses', { design, converter, opts, op }),
    engine<WindingLayout>('winding_layout', { design }),
    engine<EffectiveCore>('effective_core', { design }),
    engine<DataCheck[]>('data_checks', { design }).catch((): DataCheck[] => []),
  ]);
  const modes = modesOf(L);
  const ipk = worst(modes, (e) => e.ipk_max, 'max');
  // L falls with the current: the lowest L of the mode with the highest Ipk is the L at that Ipk.
  const lAt = ipk ? modes.find((e) => e.mode === ipk.mode)?.l_min?.value : null;
  const lAtIpk = finite(lAt) ? lAt : null;
  const ocp = finite(converter.ocp_a) && converter.ocp_a > 0 ? converter.ocp_a : 0;
  const top = Math.max(ocp, 1.2 * (ipk?.value ?? 0));
  const iMax = niceCeil(top > 0 ? top : 1);

  const keys = (['boost_current', 'buck_ripple'] as const).filter((k) => runs(L, k));
  const [li, ws] = await Promise.all([
    engine<LiResult>('li_curves', { designs: [design], i_max: iMax, n: 241 }).catch((): LiResult | null => null),
    Promise.all(keys.map((k) => engine<Waveform>('waveform', { design, converter, op: L.reference[k], opts }))),
  ]);
  const waves: Wave[] = [];
  keys.forEach((k, i) => {
    const w = ws[i];
    if (w && w.valid) waves.push({ key: k, name: POINTS.find(([p]) => p === k)?.[1] ?? k, sol: L[k], w });
  });

  // DC-bias curves from 1 Oe (a whole decade lower for a lower valley) to the end of the catalog
  // graphs, FIT_H_MAX_OE; further only when an excursion goes beyond it (then extrapolated).
  const hs = waves.flatMap((x) => [x.w.valley.h_oe, x.w.peak.h_oe]).filter((h) => finite(h) && h > 0);
  const hMin = Math.min(1, ...hs.map((h) => Math.pow(10, Math.floor(Math.log10(h)))));
  const hTop = Math.max(0, ...hs);
  const hMax = hTop > FIT_H_MAX_OE ? Math.pow(10, Math.ceil(Math.log10(hTop))) : FIT_H_MAX_OE;
  const mu = waves.length ? await engine<MuCurve[]>('mu_curves', { design, h_min: hMin, h_max: hMax, n: 300 }) : [];
  return { src, L, layout, ec, dataChecks: Array.isArray(dataChecks) ? dataChecks : [], li, iMax, ipk, lAtIpk, waves, mu, hTop, hMax };
}

/** Production spread of the %µ curve in use as the data gives it, with its source; null when the
 *  data gives none. The catalog curves have +20 % / −10 % (Micrometals, printed p.4); a fit with
 *  its own check point (mix -26 from the T90-26 datasheet) has the minimum against the nominal. */
function curveSpread(dz: Design): { range: string; src: string } | null {
  const mat = dz.material;
  const fit = mat?.dc_bias?.find((x) => x.id === dz.bias_fit) ?? mat?.dc_bias?.[0];
  const chk = mat?.dc_bias_check;
  if (fit && fit.id !== 'catalog' && chk && finite(chk.min_pct) && finite(chk.nominal_pct) && chk.nominal_pct > 0) {
    return {
      range: `minimum ${u(signed((chk.min_pct / chk.nominal_pct - 1) * 100, 1), '%')} at ${u(val(chk.h_oe), 'Oe')}`,
      src: pretty(chk.source),
    };
  }
  if (fit?.id === 'catalog' && isMicrometals(dz)) return { range: '+20 % / −10 %', src: 'catalog printed p.4' };
  return null;
}

function isMicrometals(dz: Design): boolean {
  return /micrometals/i.test(String(dz.material?.vendor ?? ''));
}

/** "a, b, source; c, source": neighbouring items with the same source share it. */
function withSources(items: { text: string; src: string }[]): string {
  const groups: { texts: string[]; src: string }[] = [];
  for (const x of items) {
    const last = groups[groups.length - 1];
    if (last && last.src === x.src) last.texts.push(x.text);
    else groups.push({ texts: [x.text], src: x.src });
  }
  return groups.map((g) => g.texts.join(', ') + (g.src ? `, ${g.src}` : '')).join('; ');
}

// ---------------------------------------------------------------------------------------------
// Document parts

/** Width of the A4 text column in CSS px (210 mm - 2 x 14 mm at 96 dpi). */
const PAGE_W = 688;
/** Natural size of the charts: drawn at the report palette's font size, shown scaled to PAGE_W. */
const CHART_W = 900;
/** Natural width of the core drawing (the wide layout of the report palette). */
const CORE_W = 1125;
/** Display scale of the schematics: the widest (four-switch, about 870 px) fills the column. */
const SCH_SCALE = PAGE_W / 870;

/** Numbering of tables and figures (in document order), and id prefixes of the embedded SVG. */
class Doc {
  private figs = 0;
  private tabs = 0;
  private svgs = 0;
  /** Number of the acceptance-check table, for references from later sections. */
  checksTable = 0;
  fig(): number {
    return ++this.figs;
  }
  tab(): number {
    return ++this.tabs;
  }
  /** Number the next table will get. */
  nextTab(): number {
    return this.tabs + 1;
  }
  uid(): string {
    return `s${++this.svgs}`;
  }
}

/**
 * SVG ready to sit inline in the page: no XML prolog, no <style> element and no classes (ECharts
 * writes hover rules there; a style element in an HTML page applies to the whole document), ids
 * and references prefixed so that two charts never share an id, and the root sized to the width it
 * is shown at (the view box keeps the drawing's own coordinates).
 */
function inlineSvg(doc: Doc, svg: string, width: number, label: string): Html {
  const uid = doc.uid();
  let root = true;
  const s = svg
    .replace(/<\?xml[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, (tag) => {
      if (tag.startsWith('</') || tag.startsWith('<!')) return tag;
      let t = tag
        .replace(/\sclass="[^"]*"/g, '')
        .replace(/\sid="([^"]*)"/g, (_m, id: string) => ` id="${uid}-${id}"`)
        .replace(/url\(#/g, `url(#${uid}-`)
        .replace(/(\s(?:xlink:)?href=")#/g, (_m, a: string) => `${a}#${uid}-`);
      if (root && /^<svg\b/.test(t)) {
        root = false;
        t = sizeRoot(t, width, label);
      }
      return t;
    });
  return new Html(s.trim());
}

function sizeRoot(tag: string, width: number, label: string): string {
  const vb = /\sviewBox="([^"]*)"/.exec(tag)?.[1].trim().split(/[\s,]+/).map(Number);
  const w0 = Number(/\swidth="([\d.]+)"/.exec(tag)?.[1]);
  const h0 = Number(/\sheight="([\d.]+)"/.exec(tag)?.[1]);
  const vw = vb && vb.length === 4 && vb[2] > 0 ? vb[2] : w0;
  const vh = vb && vb.length === 4 && vb[3] > 0 ? vb[3] : h0;
  const h = vw > 0 && vh > 0 ? (width * vh) / vw : width / 2;
  let t = tag.replace(/\s(?:width|height)="[^"]*"/g, '');
  if (!/\sviewBox=/.test(t) && w0 > 0 && h0 > 0) t = t.replace(/^<svg\b/, `<svg viewBox="0 0 ${w0} ${h0}"`);
  const aria = /\saria-label=/.test(t) ? '' : ` role="img" aria-label="${esc(label)}"`;
  return t.replace(/^<svg\b/, `<svg width="${Math.round(width)}" height="${Math.round(h)}"${aria}`);
}

function figure(doc: Doc, art: Html, caption: Part, cls = ''): Html {
  const no = doc.fig();
  return html`<figure class="${cls}"><div class="art">${art}</div><figcaption><span class="no">Figure ${no}.</span> ${caption}</figcaption></figure>`;
}

/** A figure that could not be drawn: the reason instead of the art (numbering stays continuous). */
function missingFigure(doc: Doc, why: string, caption: Part): Html {
  return figure(doc, html`<p class="missing">${why}</p>`, caption);
}

function chart(doc: Doc, build: () => Option | null, h: number, label: string, caption: Part): Html | null {
  let opt: Option | null;
  let svg: string;
  try {
    opt = build();
    if (!opt) return null;
    svg = renderSvg(opt, CHART_W, h);
  } catch (e) {
    return missingFigure(doc, `Chart not available: ${e instanceof Error ? e.message : String(e)}`, caption);
  }
  return figure(doc, inlineSvg(doc, svg, PAGE_W, label), caption, 'chart');
}

interface Col {
  h: Part;
  num?: boolean;
  w?: string;
}

function cell(tag: 'td' | 'th', c: Part, num: boolean | undefined): Html {
  return new Html(`<${tag}${num ? ' class="num"' : ''}>${part(c)}</${tag}>`);
}

/** Row across all columns of a table: a group heading. */
class GroupRow {
  constructor(readonly row: Html) {}
}

function groupRow(title: string, span: number): GroupRow {
  return new GroupRow(html`<tr class="group"><th colspan="${span}" scope="colgroup">${title}</th></tr>
`);
}

/** Tables up to this many rows move to the next page as a whole instead of splitting. */
const KEEP_ROWS = 12;
/** Rows of a longer table that stay together at its start, at its end and after a group heading. */
const EDGE_ROWS = 3;

/**
 * Table body for print: a short table stays whole (the `keep` class on the table); a longer one
 * may split between rows, but never leaves fewer than EDGE_ROWS rows at its start or end on a page
 * and never a group heading without its first two rows. Rows that must stay together share a
 * tbody with break-inside: avoid.
 */
function bodies(rows: (Html | GroupRow)[]): { body: Html; keep: boolean } {
  const n = rows.length;
  if (n <= KEEP_ROWS) return { body: html`<tbody>${rows.map((r) => (r instanceof GroupRow ? r.row : r))}</tbody>`, keep: true };
  const chunks: (Html | GroupRow)[][] = [];
  rows.forEach((r, i) => {
    const glued = i > 0 && (i < EDGE_ROWS || i > n - EDGE_ROWS || rows[i - 1] instanceof GroupRow || (i > 1 && rows[i - 2] instanceof GroupRow));
    if (glued) chunks[chunks.length - 1].push(r);
    else chunks.push([r]);
  });
  const body = chunks.map(
    (c) => html`<tbody${c.length > 1 ? new Html(' class="keep"') : ''}>${c.map((r) => (r instanceof GroupRow ? r.row : r))}</tbody>`,
  );
  return { body: html`${body}`, keep: false };
}

/** Data table with a numbered caption above it; `num` columns are right-aligned. A row is a list of
 *  cells or a group heading (groupRow). */
function table(doc: Doc, caption: Part, cols: Col[], rows: (Part[] | GroupRow)[], cls = ''): Html {
  const no = doc.tab();
  const colgroup = cols.some((c) => c.w) ? html`<colgroup>${cols.map((c) => (c.w ? html`<col style="width:${c.w}"/>` : html`<col/>`))}</colgroup>` : '';
  const { body, keep } = bodies(
    rows.map((r) => (r instanceof GroupRow ? r : html`<tr>${r.map((c, i) => cell('td', c, cols[i]?.num))}</tr>
`)),
  );
  return html`<table class="data ${cls}${keep ? ' keep' : ''}"><caption><span class="no">Table ${no}.</span> ${caption}</caption>${colgroup}
<thead><tr>${cols.map((c) => cell('th', c.h, c.num))}</tr></thead>
${body}</table>`;
}

/** Two-column table of named values with a numbered caption. */
function kvTable(doc: Doc, caption: Part, rows: [Part, Part][]): Html {
  const no = doc.tab();
  const { body, keep } = bodies(rows.map(([k, v]) => html`<tr><th scope="row">${k}</th><td>${v}</td></tr>
`));
  return html`<table class="kv${keep ? ' keep' : ''}"><caption><span class="no">Table ${no}.</span> ${caption}</caption>
${body}</table>`;
}

function section(no: number, title: string, body: Part, brk = false): Html {
  return html`<section class="${brk ? 'brk' : ''}"><h2><span class="no">${no}</span>${title}</h2>
${body}</section>
`;
}

// ---------------------------------------------------------------------------------------------
// Title block and summary

const LOGO = new Html(
  '<svg class="logo" viewBox="8 6 48 52" width="20" height="22" aria-hidden="true">' +
    '<circle cx="32" cy="30" r="14" fill="none" stroke="#111111" stroke-width="8"/>' +
    '<path d="M27.4 36.9L21.0 46.3M24.4 33.3L13.9 37.9M23.8 28.7L12.5 27.0M25.8 24.5L17.2 17.0M29.7 22.0L26.5 11.1M34.3 22.0L37.5 11.1M38.2 24.5L46.8 17.0M40.2 28.7L51.5 27.0M39.6 33.3L50.1 37.9M36.6 36.9L43.0 46.3M21.0 46.3V55M43.0 46.3V55" ' +
    'fill="none" stroke="#086b37" stroke-width="2.6" stroke-linecap="round"/></svg>',
);

function titleBlock(d: ReportData): Html {
  const s = d.src;
  const dz = s.design;
  const c = s.converter;
  // The file name only: the folder can hold the user name and is no part of the design.
  const name = s.filePath ? (s.filePath.split(/[\\/]/).pop() ?? '') || s.filePath : null;
  const file = name ? (s.dirty ? `${name} (with unsaved changes; this report shows the current inputs)` : name) : 'Not saved to a file';
  const sub = [
    partName(dz),
    dz.material?.name ?? '',
    `N ${dz.turns}`,
    wireText(dz),
    `${topologyName(c.topology)}, fsw ${val(c.fsw_hz / 1000)} kHz`,
  ].filter(Boolean);
  return html`<header class="mast"><div class="brand">${LOGO}<span>Toroid Designer</span></div><div class="kind">Inductor design report</div></header>
<h1>${s.projectName.trim() || 'Untitled'}</h1>
<p class="subtitle">${sub.join(' · ')}</p>
<dl class="meta">
<div><dt>Date</dt><dd>${stamp(s.date)}</dd></div>
<div><dt>Software</dt><dd>Toroid Designer ${s.version}, ${s.engine} engine</dd></div>
<div class="wide"><dt>Project file</dt><dd class="path">${file}</dd></div>
</dl>`;
}

/** Report labels for the engine's check ids; other ids keep the engine label. */
const CHECK_LABEL: Record<string, string> = {
  k_buck: 'Buck mode K = ΔI max / IL max',
  k_boost: 'Boost mode K = ΔI max / IL max',
  ipk_ocp: 'Peak current below OCP',
  mu_min: 'Lowest %µ at the peak current',
  dt: 'Temperature rise',
  // Worst case over the operating range; where it occurs is in the "at" column.
  j: 'Highest current density J',
  fit_inner: 'Passes against one layer of the inner circumference',
  fit_full: 'Passes within the full winding of the winding table',
  t_core: 'Core temperature, ambient + rise',
  // Where the core reaches the aging threshold, else the hottest point (the "at" column says which).
  core_cu: 'Core loss / copper loss',
};

/** Limit column of a check: the rule and the limit; for an information row what its threshold
 *  means. */
function limitCell(c: Check, dg: number): string {
  const rule = RULE[c.rule];
  if (rule) return `${rule} ${f(c.limit, dg)}`;
  if (!finite(c.limit)) return NONE;
  if (c.id === 'fit_inner') return `${f(c.limit, 0)} per layer`;
  if (c.id === 't_core') return `aging from ${f(c.limit, 0)}`;
  if (c.id === 'core_cu') return `≤ ${f(c.limit, 0)} advised`;
  return f(c.limit, dg);
}

const RULE: Record<string, string> = { le: '≤', lt: '<', ge: '≥' };

function checkLabel(c: Check): string {
  return CHECK_LABEL[c.id] ?? pretty(c.label);
}

function checkDigits(c: Check): number {
  if (c.unit === 'passes') return 0;
  if (c.unit === '%' || c.unit === 'C') return 1;
  if (c.unit === '') return 3;
  return 2;
}

/** Share of the limit used: value / limit, or limit / value for a lower limit. */
function utilisation(c: Check): number | null {
  if (c.rule === 'info' || !finite(c.value) || !finite(c.limit)) return null;
  if (c.rule === 'ge') return c.value > 0 ? (c.limit / c.value) * 100 : null;
  return c.limit > 0 ? (c.value / c.limit) * 100 : null;
}

/** Utilisation bar: 0 to 125 % of the limit, the mark at 100 %. */
function bar(use: number | null, pass: boolean): Html {
  if (use === null) return html`<span class="muted">${NONE}</span>`;
  const w = Math.max(0, Math.min(use, 125)) / 1.25;
  return html`<span class="ubar"><span class="fill ${pass ? 'ok' : 'bad'}" style="width:${f(w, 1)}%"></span><span class="mark"></span></span><span class="utxt">${pct(use)}</span>`;
}

function result(c: Check): Html {
  if (c.rule === 'info') return html`<span class="res info">Information</span>`;
  return c.pass ? html`<span class="res ok">Pass</span>` : html`<span class="res bad">Fail</span>`;
}

function summary(doc: Doc, d: ReportData): Html {
  const { L, src, layout, ec } = d;
  const dz = src.design;
  const c = src.converter;
  const checks = L.checks ?? [];
  const limits = checks.filter((x) => x.rule !== 'info');
  const failed = limits.filter((x) => !x.pass);

  const modes = modesOf(L);
  const ptot = worst(modes, (e) => e.p_total_max, 'max');
  const dt = worst(modes, (e) => e.dt_max, 'max');
  const used = (layout.layers ?? []).reduce((a, l) => a + (finite(l.used) ? l.used : 0), 0);
  const left = Math.max(0, (layout.passes ?? 0) - used);
  const l0 = d.li?.curves?.[0]?.l0_uh;
  const nLayers = (layout.layers ?? []).length;
  const key: [Part, Part][] = [
    ['Inductor', `${partName(dz)}, ${dz.material?.name ?? ''}, N ${dz.turns}, ${wireText(dz)}`],
    ['Inductance at zero bias L0', `${u(f(l0, 1), 'µH')} (AL used ${u(f(ec.al_nh, 1), 'nH/N²')})`],
    [
      'Inductance at the highest peak current',
      d.ipk ? `${u(f(d.lAtIpk, 1), 'µH')} at Ipk ${u(f(d.ipk.value, 2), 'A')} (${whereText(d.ipk)})` : NONE,
    ],
    [
      'Highest total loss',
      // A point without a steady temperature has no finite loss or rise (sent as null).
      ptot && modes.every((e) => finite(e.dt_max?.value))
        ? `${u(f(ptot.value, 0), 'mW')}, temperature rise up to ${u(f(dt?.value, 1), '°C')} (${whereText(ptot)})`
        : modes.length
          ? 'No finite value: the losses have no steady state in the model (see the temperature rise check)'
          : NONE,
    ],
    [
      'Winding',
      `${layout.passes} passes in ${nLayers} ${nLayers === 1 ? 'layer' : 'layers'}` +
        (left > 0 ? `, ${left} do not fit` : `, clear hole ${u(f(layout.hole_mm, 1), 'mm')}`) +
        `; Rdc ${u(f(milli(L.winding.rdc_ohm), 1), 'mΩ')} at ${u(val(L.winding.rdc_temp_c), '°C')}`,
    ],
    [
      'Converter',
      `${topologyName(c.topology)}, Vin ${val(c.vin_min)} to ${u(val(c.vin_max), 'V')}, Vout ${val(c.vout_min)} to ${u(val(c.vout_max), 'V')}, ` +
        `Iout ${u(val(c.iout_max), 'A')}, fsw ${u(val(c.fsw_hz / 1000), 'kHz')}`,
    ],
  ];

  const rows = checks.map((x): Part[] => {
    const dg = checkDigits(x);
    return [
      checkLabel(x),
      f(x.value, dg),
      limitCell(x, dg),
      unitText(x.unit),
      bar(utilisation(x), x.pass),
      result(x),
      // The engine names the place, or says that the range has no operating point.
      String(x.at ?? '').trim() ? pretty(x.at) : NONE,
    ];
  });
  const keyTable = kvTable(doc, 'Key results', key);
  doc.checksTable = doc.nextTab();
  const checkTable = table(
    doc,
    'Acceptance checks. Utilisation: value / limit (limit / value for a lower limit); the mark is at 100 %.',
    [{ h: 'Check', w: '27%' }, { h: 'Value', num: true }, { h: 'Limit', num: true }, { h: 'Unit' }, { h: 'Utilisation' }, { h: 'Result' }, { h: 'Worst case at', w: '21%' }],
    rows,
    'checks',
  );
  const ref = `table ${doc.checksTable}`;
  // What the checks rest on: the AL and %µ settings and the copper temperature.
  const tol = finite(dz.core?.al_tol_pct) && dz.core.al_tol_pct > 0 ? dz.core.al_tol_pct : null;
  const measured = finite(dz.al_override_nh) && dz.al_override_nh > 0;
  const tolSet = finite(dz.al_tol_pct) && Math.abs(dz.al_tol_pct) > 1e-9;
  const muOn = finite(dz.mu_factor) && Math.abs(dz.mu_factor - 1) > 1e-9;
  const alSet = measured
    ? `the measured AL ${u(val(dz.al_override_nh), 'nH/N²')}${tolSet ? ` with ${u(signed(dz.al_tol_pct, 1), '%')}` : ''}`
    : tolSet
      ? `AL ${u(signed(dz.al_tol_pct, 1), '%')}`
      : 'nominal AL';
  const muSet = muOn ? `%µ × ${val(dz.mu_factor)}` : 'the nominal %µ curve';
  const cuSet = dz.cu_temp_auto
    ? `the copper at ambient + rise (ambient ${u(val(c.t_amb_c), '°C')})`
    : `the copper at a fixed ${u(val(dz.cu_temp_c), '°C')}`;
  // Production spread not covered by the settings (a measured AL has none).
  const spread: { text: string; src: string }[] = [];
  if (!measured && !tolSet && tol !== null) spread.push({ text: `AL ±${val(tol)} %`, src: isMicrometals(dz) ? 'catalog printed p.4' : '' });
  const cs = muOn ? null : curveSpread(dz);
  if (cs) spread.push({ text: `%µ curve ${cs.range}`, src: cs.src });
  const basis =
    ` They use ${alSet}, ${muSet} and ${cuSet}.` + (spread.length ? ` The part spread (${withSources(spread)}) is not applied.` : '');
  const notes = checks.filter((x) => String(x.note ?? '').trim());
  // %µ beyond the catalog graphs: the catalog fit is extrapolated past its range (catalog p.28);
  // another fit (the T90-26 datasheet fit) has no stated range in the data.
  const hHi = worst(modes, (e) => e.h_max, 'max');
  const fitInUse = dz.material?.dc_bias?.find((x) => x.id === dz.bias_fit) ?? dz.material?.dc_bias?.[0];
  const hNote =
    hHi && hHi.value > FIT_H_MAX_OE && isMicrometals(dz)
      ? html`<p><strong>${CHECK_LABEL.mu_min}:</strong> the peak H reaches ${u(f(hHi.value, 0), 'Oe')} (${whereText(hHi)}), above ${val(FIT_H_MAX_OE)} Oe, the end of the catalog graphs (printed p.26). ${
          fitInUse?.id === 'catalog'
            ? 'The %µ there is extrapolated from the catalog fit, which holds on the graph range only (p.28).'
            : `The fit in use (${lowerFirst(fitName(fitInUse?.label, fitInUse?.id))}) has no stated H range in the data.`
        }</p>`
      : null;
  const notesHtml =
    notes.length || hNote
      ? html`<div class="cnotes">${notes.map((x) => html`<p><strong>${checkLabel(x)}:</strong> ${pretty(String(x.note))}</p>`)}${hNote ?? ''}</div>`
      : '';
  let verdict: Html;
  if (!modes.length) {
    // The engine still lists the checks that need an operating point, without a value; a winding
    // check needs none and can fail on its own.
    const valued = failed.filter((x) => finite(x.value));
    verdict = html`<div class="verdict bad"><strong>No operating point.</strong> The converter ranges give no operating point in this topology, so the checks that need one have no value (${ref}). Check the Vin and Vout ranges against the topology.${
      valued.length ? ` Also failing: ${valued.map((x) => checkLabel(x)).join('; ')}.` : ''
    }</div>`;
  } else if (!limits.length) {
    verdict = html`<div class="verdict bad"><strong>No acceptance checks.</strong> The converter ranges give no operating point in this topology.</div>`;
  } else if (!failed.length) {
    verdict = html`<div class="verdict ok"><strong>All ${limits.length} acceptance checks pass.</strong> The limits apply to the worst case over the Vin–Vout range at full load (${ref}).${basis}</div>`;
  } else {
    verdict = html`<div class="verdict bad"><strong>${failed.length} of ${limits.length} acceptance checks fail:</strong> ${failed
      .map((x) => checkLabel(x))
      .join('; ')} (${ref}).${basis}</div>`;
  }
  return html`${verdict}
${keyTable}
${checkTable}
${notesHtml}`;
}

// ---------------------------------------------------------------------------------------------
// Inductor design

/** Recognised catalog colour code (first colour a paint, second a paint or Clear), as coreFinish. */
function codeKnown(raw: string): boolean {
  const parts = String(raw ?? '')
    .split('/')
    .map((x) => x.trim())
    .filter(Boolean);
  if (parts.length < 1 || parts.length > 2) return false;
  return parts.every((p, i) => paintColor(p) !== null || (i === 1 && p.toLowerCase() === 'clear'));
}

function swatches(fin: CoreFinish): Html {
  const cols = fin.body === fin.face ? [fin.body] : [fin.body, fin.face];
  return html`${cols.map((x) => html`<span class="sw" style="background:${x}"></span>`)}`;
}

function layersText(layout: WindingLayout): string {
  const ls = layout.layers ?? [];
  if (!ls.length) return 'None';
  return ls.map((l, i) => `layer ${i + 1}: ${l.used} of ${l.capacity}`).join(', ');
}

function design(doc: Doc, d: ReportData): Html {
  const { src, layout, ec, L } = d;
  const dz = src.design;
  const core = dz.core;
  const mat = dz.material;
  const w = L.winding;
  const fin = coreFinish(core, mat);
  const micrometals = /micrometals/i.test(String(mat?.vendor ?? ''));
  const known = !fin.parylene && codeKnown(mat?.color_code ?? '');
  const raw = String(mat?.color_code ?? '').trim();

  const colour: Html = fin.parylene
    ? html`${swatches(fin)}None (Parylene C coated)`
    : known
      ? html`${swatches(fin)}${fin.label} (body / top face, by convention)`
      : html`${swatches(fin)}${raw || 'None'} (not a catalog colour code)`;
  const finish = fin.parylene
    ? 'Parylene C, at least 500 Vrms (catalog p.3)'
    : micrometals && known
      ? 'UL94V-0, at least 500 Vrms (catalog p.3)'
      : 'Not specified';
  const coated =
    core.od_max_coated_mm || core.id_min_coated_mm || core.ht_max_coated_mm
      ? `OD ≤ ${f(layout.od_coated_max_mm, 2)}, ID ≥ ${f(layout.id_coated_min_mm, 2)}, HT ≤ ${u(f(layout.ht_coated_max_mm, 2), 'mm')}`
      : 'Not in the data (nominal size used)';
  const tol = core.tol_in;
  const stackRows: [Part, Part][] =
    dz.stack > 1 ? [['Stack height (nominal)', `${u(f(layout.stack_ht_mm, 2), 'mm')} (${dz.stack} × ${u(f(core.ht_mm, 2), 'mm')})`]] : [];
  const coreRows: [Part, Part][] = [
    ['Part', dz.stack > 1 ? `${partName(dz)} (${dz.stack} stacked cores)` : partName(dz)],
    ['Material', [mat?.name, mat?.vendor].filter(Boolean).join(', ') || NONE],
    ['Initial permeability µi', val(mat?.mu_i)],
    ['Colour code', colour],
    ['Finish', finish],
    ['Size, one core (nominal)', `OD ${f(core.od_mm, 2)} × ID ${f(core.id_mm, 2)} × HT ${u(f(core.ht_mm, 2), 'mm')}`],
    ['Coated limits', coated],
    ...(tol && finite(tol.od) ? ([['Tolerance', `OD ±${f(tol.od, 3)}, ID ±${f(tol.id, 3)}, HT ±${f(tol.ht, 3)} in`]] as [Part, Part][]) : []),
    ...stackRows,
    ['Magnetic path length le', u(f(ec.le_cm, 2), 'cm')],
    [`Cross-section Ae${dz.stack > 1 ? ' (stack)' : ''}`, u(f(ec.ae_cm2, 3), 'cm²')],
    [`Volume Ve${dz.stack > 1 ? ' (stack)' : ''}`, u(f(ec.ve_cm3, 2), 'cm³')],
    ['Window area WA', u(f(ec.wa_cm2, 3), 'cm²')],
    [`Surface area SA${dz.stack > 1 ? ' (stack)' : ''}`, `${u(f(ec.sa_cm2, 2), 'cm²')}${finite(dz.sa_override_cm2) && dz.sa_override_cm2 > 0 ? ' (entered)' : ''}`],
    ['Mass, one core', finite(core.mass_g) ? u(val(core.mass_g), 'g') : 'Not in the data'],
  ];

  const fit = mat?.dc_bias?.find((x) => x.id === dz.bias_fit) ?? mat?.dc_bias?.[0];
  const l0 = d.li?.curves?.[0]?.l0_uh;
  const alNom = `${u(f(core.al_nh, 1), 'nH/N²')} per core ±${val(core.al_tol_pct)} %` + (dz.stack > 1 ? `, ${u(f(ec.al_nominal_nh, 1), 'nH/N²')} for the stack` : '');
  const indRows: [Part, Part][] = [
    ['AL, catalog', alNom],
    ['AL, measured', finite(dz.al_override_nh) && dz.al_override_nh > 0 ? `${u(val(dz.al_override_nh), 'nH/N²')} (entered for the stack)` : 'Not entered'],
    ['AL tolerance applied', u(signed(dz.al_tol_pct, 1), '%')],
    ['AL used', u(f(ec.al_nh, 1), 'nH/N²')],
    ['Permeability from AL', f(ec.mu_from_al, 1)],
    ['DC-bias fit', fit ? `${fitName(fit.label, fit.id)}${fitFormula(fit.label) ? `: ${fitFormula(fit.label)}` : ''}` : NONE],
    ['%µ multiplier', finite(dz.mu_factor) && Math.abs(dz.mu_factor - 1) > 1e-9 ? `× ${val(dz.mu_factor)}` : 'None (× 1)'],
    ['Inductance at zero bias L0', u(f(l0, 2), 'µH')],
    ['Inductance at the highest peak current', d.ipk ? `${u(f(d.lAtIpk, 2), 'µH')} at ${u(f(d.ipk.value, 2), 'A')}` : NONE],
  ];

  const used = (layout.layers ?? []).reduce((a, l) => a + (finite(l.used) ? l.used : 0), 0);
  const left = Math.max(0, (layout.passes ?? 0) - used);
  const fitText = !(layout.overall_mm > 0)
    ? 'No wire size'
    : left > 0
      ? `${left} of ${layout.passes} passes do not fit inside the core`
      : 'All passes fit inside the core';
  // Whole turns as the check counts them (242.98 allows 242, not 243).
  const full = finite(w.table_full_winding)
    ? `Single layer ${u(f(wholeTurns(w.table_single_layer), 0), 'turns')}, full winding ${u(f(wholeTurns(w.table_full_winding), 0), 'turns')}` +
      (layout.within_full_winding === false ? ' (exceeded)' : ' (within)')
    : 'No table data for this core';
  const skin = finite(w.skin_depth_mm)
    ? `${u(f(w.skin_depth_mm, 3), 'mm')}${dz.wire.diameter_mm > 2 * w.skin_depth_mm ? ' (strand above 2δ)' : ''}`
    : NONE;
  const windRows: [Part, Part][] = [
    ['Turns N', String(dz.turns)],
    ['Wire', `${wireText(dz)} bare, ${u(mm(layout.overall_mm), 'mm')} overall (build ${u(mm(dz.wire.build_mm), 'mm')})`],
    ['Passes through the core', `${layout.passes} (${dz.turns} × ${Math.max(1, dz.wire.strands)})`],
    ['Layers on the inner side', layersText(layout)],
    ['Clear hole', left > 0 ? `${u(f(layout.hole_mm, 2), 'mm')}, too small for the next pass` : u(f(layout.hole_mm, 2), 'mm')],
    ['Fit', fitText],
    ['Winding table', full],
    ['Window fill', u(f(w.window_fill_pct, 1), '%')],
    ['Mean length of turn MLT', `${u(f(w.mlt_cm, 3), 'cm')}${finite(dz.mlt_override_cm) && dz.mlt_override_cm > 0 ? ' (entered)' : ''}`],
    ['Winding length (one strand)', u(f(w.length_m, 3), 'm')],
    ['Copper cross-section', u(f(w.area_mm2, 3), 'mm²')],
    [`Rdc at ${u(val(w.rdc_temp_c), '°C')}`, u(f(milli(w.rdc_ohm), 2), 'mΩ')],
    [
      'Copper temperature for the losses',
      dz.cu_temp_auto
        ? `Ambient + temperature rise, solved at each operating point (ambient ${u(val(src.converter.t_amb_c), '°C')})`
        : `Fixed, ${u(val(dz.cu_temp_c), '°C')}`,
    ],
    [`Skin depth at fsw, ${u(val(w.rdc_temp_c), '°C')}`, skin],
  ];

  const caption = [
    `L0 ${u(f(l0, 1), 'µH')}`,
    `AL used ${u(f(ec.al_nh, 1), 'nH/N²')}`,
    `Rdc ${u(f(milli(w.rdc_ohm), 1), 'mΩ')} at ${u(val(w.rdc_temp_c), '°C')}`,
    `MLT ${u(f(w.mlt_cm, 2), 'cm')}`,
    `Wire length ${u(f(w.length_m, 2), 'm')}`,
  ];
  let art: Html;
  try {
    const dr = drawCore({ core, material: mat, layout, stack: dz.stack, caption }, reportPalette, { width: CORE_W });
    art = inlineSvg(doc, dr.svg, PAGE_W, `Core drawing of ${partName(dz)}, N ${dz.turns}`);
  } catch (e) {
    art = html`<p class="missing">Drawing not available: ${e instanceof Error ? e.message : String(e)}</p>`;
  }
  const fig = figure(
    doc,
    art,
    `${partName(dz)} with N ${dz.turns}, ${wireText(dz)}, to scale: top view with every pass, side view of the ` +
      `stack and section A-A through the core wall. Dimensions in mm (nominal); the winding is placed on the coated limits.`,
    'drawing',
  );

  return html`<div class="cols">
<div>${kvTable(doc, 'Core', coreRows)}</div>
<div>${kvTable(doc, 'Inductance', indRows)}${kvTable(doc, 'Winding', windRows)}</div>
</div>
${fig}`;
}

// ---------------------------------------------------------------------------------------------
// Converter

interface ModePoint {
  mode: Mode;
  /** 'worst ripple' or 'highest current'. */
  what: string;
  name: string;
  sol: Solution;
}

/** Reference point of each mode the topology runs: buck at the worst ripple, boost at the highest
 *  current (the points with the largest stress on the inductor). */
function modePoints(d: ReportData): ModePoint[] {
  const t = d.src.converter.topology;
  const out: ModePoint[] = [];
  if (t !== 'boost' && runs(d.L, 'buck_ripple')) out.push({ mode: 'buck', what: 'worst ripple', name: 'Buck worst ripple', sol: d.L.buck_ripple });
  if (t !== 'buck' && runs(d.L, 'boost_current')) out.push({ mode: 'boost', what: 'highest current', name: 'Boost highest current', sol: d.L.boost_current });
  return out;
}

function stateCell(s: SwitchInfo | undefined): Part {
  const t = s ? switchStateText(s) : '';
  if (!t) return NONE;
  return s?.state === 'pwm' ? html`<b>${capital(t)}</b>` : capital(t);
}

function converter(doc: Doc, d: ReportData): Html {
  const c = d.src.converter;
  const o = d.src.opts;
  const t = c.topology;
  const hasBuck = t !== 'boost';
  const hasBoost = t !== 'buck';
  const spec: [Part, Part][] = [
    ['Topology', topologyName(t)],
    ['Input voltage Vin', `${val(c.vin_min)} to ${u(val(c.vin_max), 'V')}`],
    ['Output voltage Vout', `${val(c.vout_min)} to ${u(val(c.vout_max), 'V')}`],
    ['Output current Iout', `${u(val(c.iout_max), 'A')} maximum`],
    ['Output power limit Pmax', u(val(c.p_max), 'W')],
    ['Switching frequency fsw', u(val(c.fsw_hz / 1000), 'kHz')],
    ...(hasBoost ? ([['Boost efficiency η', f(c.eta_boost, 2)]] as [Part, Part][]) : []),
    ['Overcurrent protection OCP', u(val(c.ocp_a), 'A')],
    ['Ambient temperature', u(val(c.t_amb_c), '°C')],
  ];
  const thermal = d.src.design.material?.thermal;
  const aging = thermal?.aging_c;
  const agingSrc = String(thermal?.aging_source ?? '').trim();
  const lim: [Part, Part][] = [
    ...(hasBuck ? ([['Buck mode K', `≤ ${val(c.k_buck_max)}`]] as [Part, Part][]) : []),
    ...(hasBoost ? ([['Boost mode K', `≤ ${val(c.k_boost_max)}`]] as [Part, Part][]) : []),
    ['Peak current', `< OCP ${u(val(c.ocp_a), 'A')}`],
    ['Lowest %µ at Ipk', `≥ ${u(val(c.mu_min_pct), '%')}`],
    ['Temperature rise ΔT', `≤ ${u(val(c.dt_max_c), '°C')}`],
    ['Current density J', `≤ ${u(val(c.j_max_a_mm2), 'A/mm²')}`],
    ...(finite(aging)
      ? ([
          [
            'Core temperature (information)',
            `Thermal aging to be evaluated from ${u(val(aging), '°C')}${agingSrc ? ` (${pretty(agingSrc)})` : ''}`,
          ],
        ] as [Part, Part][])
      : []),
    [
      'Defaults',
      'ΔT 40 °C, %µ 40 % and ambient 25 °C: Micrometals design software (catalog printed p.37). K buck 0.5 and ' +
        'boost 0.4: TPS55289 printed p.35 has about 50 % in its example in both modes and advises under 40 % for ' +
        'maximum output current, without naming a mode. J 8 A/mm² and OCP 10 A: this tool\'s own defaults',
    ],
    [
      'Solver',
      o.iterate ? `Converged iteration (tolerance ${u(val(o.tol * 100), '%')}, at most ${o.max_iter} steps)` : 'First step only (report method)',
    ],
    ['Ipk seed', seedText(o)],
  ];
  // Tables in document order (numbering).
  const specTable = kvTable(doc, 'Specification', spec);
  const limTable = kvTable(doc, 'Limits and solver', lim);

  const pts = modePoints(d);
  const states = pts.map((p) => ({ p, sw: switchStates(t, p.mode, p.sol.duty) }));
  const swRows = switchStates(t, null, null).map((s): Part[] => [
    s.id,
    capital(s.role),
    ...states.map((x) => stateCell(x.sw.find((y) => y.id === s.id))),
  ]);
  const swTable = pts.length
    ? table(
        doc,
        t === 'fsbb'
          ? 'Ideal switch states per mode (TPS55289 datasheet 7.3.11: in the buck or the boost region one high-side MOSFET stays on).'
          : 'Ideal switch states (synchronous rectification: the two switches conduct in turn).',
        [
          { h: 'Switch', w: '11%' },
          { h: 'Role', w: '25%' },
          ...states.map((x) => ({ h: html`${capital(x.p.mode)} mode<br/><span class="sub">${capital(x.p.what)}, ${opText(x.p.sol.op)}</span>` })),
        ],
        swRows,
        'states',
      )
    : html`<p class="muted">The converter ranges give no operating point in this topology: no switch states.</p>`;

  // Inductor caption in the schematic: two short lines (the wire is in the winding table).
  const dz = d.src.design;
  const ind = (s: Solution) => [partName(dz), `N ${dz.turns}`, finite(s.l_uh) ? `L ${u(f(s.l_uh, 1), 'µH')} at Ipk` : ''].filter(Boolean).join(' · ');
  const figs = pts.map((p) => {
    let art: Html;
    try {
      const dr = drawSchematic(
        { topology: t, mode: p.mode, op: p.sol.op, solution: p.sol, inductor: ind(p.sol), title: p.name, fsw_hz: c.fsw_hz },
        reportPalette,
      );
      art = inlineSvg(doc, dr.svg, dr.w * SCH_SCALE, `${topologyName(t)} power stage, ${p.mode} mode`);
    } catch (e) {
      art = html`<p class="missing">Schematic not available: ${e instanceof Error ? e.message : String(e)}</p>`;
    }
    return figure(
      doc,
      art,
      `Power stage in ${p.mode} mode at the ${p.what} point (${opText(p.sol.op)}, Iout ${u(val(p.sol.iout), 'A')}, ` +
        `D ${f(p.sol.duty, 3)}) with the ideal switch states and the inductor current IL and ripple ΔI.`,
      'schematic',
    );
  });
  return html`<div class="cols">
<div>${specTable}</div>
<div>${limTable}</div>
</div>
${swTable}
${figs}`;
}

// ---------------------------------------------------------------------------------------------
// Operating points and mode envelope

const OP_ROWS: [string, string, (s: Solution) => string][] = [
  ['Input voltage Vin', 'V', (s) => val(s.op?.vin)],
  ['Output voltage Vout', 'V', (s) => val(s.op?.vout)],
  ['Output current Iout', 'A', (s) => f(s.iout, 3)],
  ['Mode', '', (s) => modeName(s.mode)],
  ['Duty cycle D', '', (s) => f(s.duty, 3)],
  ['Inductor current IL', 'A', (s) => f(s.il, 3)],
  ['Ripple ΔI (peak to peak)', 'A', (s) => f(s.di, 3)],
  ['Point K = ΔI / IL (information)', '', (s) => f(s.k, 3)],
  ['Peak current Ipk', 'A', (s) => f(s.ipk, 3)],
  ['RMS current Irms', 'A', (s) => f(s.irms, 3)],
  ['Magnetizing force H at Ipk', 'Oe', (s) => f(s.h_oe, 2)],
  ['Permeability %µ at Ipk', '%', (s) => f(s.mu_pct, 1)],
  ['Inductance L at Ipk', 'µH', (s) => f(s.l_uh, 2)],
  ['Peak AC flux density Bpk = ΔB/2', 'G', (s) => f(s.bpk_g, 1)],
  ['Core loss', 'mW', (s) => f(s.p_core_mw, 0)],
  ['Copper temperature for Rdc', '°C', (s) => f(s.cu_temp_c, 1)],
  ['Rdc at the copper temperature', 'mΩ', (s) => f(milli(s.rdc_ohm), 2)],
  ['Copper loss', 'mW', (s) => f(s.p_cu_mw, 0)],
  ['Total loss', 'mW', (s) => f(s.p_total_mw, 0)],
  ['Temperature rise ΔT', '°C', (s) => f(s.dt_c, 1)],
  ['Core temperature, ambient + ΔT', '°C', (s) => f(s.t_core_c, 1)],
  ['Current density J', 'A/mm²', (s) => f(s.j_a_mm2, 2)],
];

/** How the engine found the peak current of a point: "Converged in 7 steps", "First step only". */
function solverText(s: Solution, opts: SolveOptions): string {
  const n = Array.isArray(s.steps) ? s.steps.length : 0;
  const steps = `${n} ${n === 1 ? 'step' : 'steps'}`;
  if (!opts.iterate) return 'First step only';
  return s.converged ? `Converged in ${steps}` : `Not converged after ${steps}`;
}

function operatingPoints(doc: Doc, d: ReportData): Html {
  const all = POINTS.map(([k, name]) => ({ k, name, s: d.L[k] as Solution | undefined }));
  const ok = all.filter((x) => runs(d.L, x.k)) as { k: PointKey; name: string; s: Solution }[];
  // A point that does not run: outside what the converter can run at all, at Vin = Vout (no buck
  // or boost operation in the model), or run by the converter in the other mode (a range without
  // boost operation leaves the boost reference points at Vin > Vout).
  const topo = d.src.converter.topology;
  const rest = all.filter((x) => !runs(d.L, x.k));
  const out = rest.filter((x) => !(x.s && canRun(topo, x.s.op)));
  const equal = rest.filter((x) => x.s && canRun(topo, x.s.op) && x.s.op.vin === x.s.op.vout) as { k: PointKey; name: string; s: Solution }[];
  const other = rest.filter((x) => x.s && canRun(topo, x.s.op) && x.s.op.vin !== x.s.op.vout) as { k: PointKey; name: string; s: Solution }[];
  const limited = ok.filter((x) => finite(x.s.iout) && finite(x.s.op?.iout) && x.s.iout < x.s.op.iout * (1 - 1e-6));
  const notes: Html[] = [];
  if (limited.length)
    notes.push(html`<p class="note">Output current limited by Pmax = ${u(val(d.src.converter.p_max), 'W')} at: ${limited.map((x) => `${x.name} (Iout ${u(f(x.s.iout, 3), 'A')} of ${u(val(x.s.op.iout), 'A')})`).join('; ')}.</p>`);
  if (out.length)
    notes.push(html`<p class="note">Outside the operating range of the ${topologyName(d.src.converter.topology).toLowerCase()} converter and not shown: ${out.map((x) => `${x.name} (${opText(x.s?.op)})`).join('; ')}.</p>`);
  if (equal.length)
    notes.push(html`<p class="note">At Vin = Vout, without buck or boost operation in the model, and not shown: ${equal.map((x) => `${x.name} (${opText(x.s.op)})`).join('; ')}.</p>`);
  if (other.length)
    notes.push(html`<p class="note">Run in the other mode and not shown: ${other.map((x) => `${x.name} (${opText(x.s.op)}, ${x.s.mode} mode)`).join('; ')}.</p>`);
  if (!ok.length) return html`<p class="muted">No operating point lies in the range of this converter.</p>${notes}`;
  const rows = OP_ROWS.map(([label, unit, get]): Part[] => [label, unit, ...ok.map((x) => get(x.s))]);
  rows.push(['Solver result', '', ...ok.map((x) => solverText(x.s, d.src.opts))]);
  const runaway = ok.filter((x) => !finite(x.s.ipk));
  if (runaway.length)
    notes.unshift(
      html`<p class="note">No finite solution at: ${runaway.map((x) => x.name).join('; ')}. The peak current grows with every step of the iteration, so the values that depend on it are not given.</p>`,
    );
  return html`${table(
    doc,
    `Reference points and the custom point. Values at the peak current with the inductance found there; K of a single point is ` +
      `information only (the limit applies to mode K, table ${doc.checksTable}).`,
    [{ h: 'Quantity', w: '30%' }, { h: 'Unit', w: '8%' }, ...ok.map((x) => ({ h: x.name, num: true }))],
    rows,
    'points',
  )}${notes}`;
}

type EnvGet = (e: ModeEnvelope) => At | number | null | undefined;

const ENV_ROWS: [string, string, EnvGet, number][] = [
  ['Operating points evaluated', '', (e) => e.points, 0],
  ['Highest IL', 'A', (e) => e.il_max, 3],
  ['Highest ΔI', 'A', (e) => e.di_max, 3],
  ['Mode K = ΔI max / IL max', '', (e) => e.k_mode, 3],
  ['Highest point K (information)', '', (e) => e.k_point_max, 3],
  ['Highest peak current Ipk', 'A', (e) => e.ipk_max, 3],
  ['Highest H', 'Oe', (e) => e.h_max, 2],
  ['Lowest %µ', '%', (e) => e.mu_min, 1],
  ['Lowest inductance L', 'µH', (e) => e.l_min, 2],
  ['Highest core loss', 'mW', (e) => e.p_core_max, 0],
  ['Highest copper loss', 'mW', (e) => e.p_cu_max, 0],
  ['Highest total loss', 'mW', (e) => e.p_total_max, 0],
  ['Highest temperature rise', '°C', (e) => e.dt_max, 1],
  ['Highest current density J', 'A/mm²', (e) => e.j_max, 2],
];

function atShort(a: At): string {
  return finite(a.vin) && finite(a.vout) ? `${val(a.vin)} → ${u(val(a.vout), 'V')}` : NONE;
}

function envelope(doc: Doc, d: ReportData): Html {
  const modes = modesOf(d.L);
  if (!modes.length) return html`<p class="muted">No operating point of the converter range lies in this topology.</p>`;
  const c = d.src.converter;
  const cols: Col[] = [{ h: 'Quantity', w: '30%' }, { h: 'Unit', w: '7%' }];
  for (const e of modes) cols.push({ h: `${modeName(e.mode)} mode`, num: true }, { h: 'At Vin → Vout', num: true });
  const rows = ENV_ROWS.map(([label, unit, get, dg]): Part[] => {
    const r: Part[] = [label, unit];
    for (const e of modes) {
      const v = get(e);
      if (v !== null && typeof v === 'object') r.push(f(v.value, dg), atShort(v));
      else r.push(f(v, dg), '');
    }
    return r;
  });
  const lim: Part[] = ['Mode K limit', ''];
  for (const e of modes) lim.push(`≤ ${val(e.mode === 'buck' ? c.k_buck_max : c.k_boost_max)}`, '');
  rows.splice(4, 0, lim);
  return table(
    doc,
    'Worst case per mode over the Vin–Vout range at full load (Vin = Vout excluded: zero ripple in this model).',
    cols,
    rows,
    'envelope',
  );
}

// ---------------------------------------------------------------------------------------------
// Charts

function liChart(doc: Doc, d: ReportData): Html | null {
  const cv = d.li?.curves?.[0];
  const dz = d.src.design;
  const ocp = d.src.converter.ocp_a;
  const fit = dz.material?.dc_bias?.find((x) => x.id === dz.bias_fit) ?? dz.material?.dc_bias?.[0];
  const caption =
    `Inductance against current, ${partName(dz)}, N ${dz.turns}, ${fit ? lowerFirst(fitName(fit.label, fit.id)) : 'DC-bias fit'}` +
    `${finite(dz.mu_factor) && Math.abs(dz.mu_factor - 1) > 1e-9 ? ` × ${val(dz.mu_factor)}` : ''}` +
    (d.ipk ? `. Highest peak current ${u(f(d.ipk.value, 2), 'A')} (${whereText(d.ipk)})` : '') +
    (finite(ocp) && ocp > 0 ? `, OCP ${u(val(ocp), 'A')}.` : '.');
  if (!cv || !Array.isArray(cv.i) || cv.i.length < 2) return missingFigure(doc, 'No L-I curve from the engine.', caption);
  const data = cv.i.map((x, k): [number, number] => [x, cv.l_uh[k]]).filter(([x, y]) => finite(x) && finite(y));
  const vlines: Ref[] = [];
  if (d.ipk) vlines.push({ value: d.ipk.value, label: `Ipk max ${f(d.ipk.value, 2)} A`, kind: 'mark' });
  if (finite(ocp) && ocp > 0) vlines.push({ value: ocp, label: `OCP ${val(ocp)} A`, kind: 'limit' });
  const points: Pt[] = d.ipk && d.lAtIpk !== null ? [{ x: d.ipk.value, y: d.lAtIpk, label: `${f(d.lAtIpk, 1)} µH` }] : [];
  return chart(
    doc,
    () => {
      const o = lineOption(
        reportPalette,
        { xName: 'I [A]', yName: 'L [µH]', xMin: 0, xMax: d.iMax, yMin: 0, series: [{ name: '_L', data }], vlines, points, legend: 'inside' },
        false,
      );
      // The point label (right of the point) goes just above the falling curve instead of across it.
      for (const s of o.series as { type?: string; label?: Record<string, unknown> }[]) if (s.type === 'scatter' && s.label) s.label.offset = [0, -11];
      return o;
    },
    360,
    'Inductance against current',
    caption,
  );
}

function pointCaption(x: Wave): string {
  const s = x.sol;
  return `${x.name} (${opText(s.op)}, Iout ${u(val(s.iout), 'A')})`;
}

function charts(doc: Doc, d: ReportData): Html {
  const out: (Html | null)[] = [liChart(doc, d)];
  const fits = curvesInUseFirst(d.mu, d.src.design.bias_fit);
  const muMin = finite(d.src.converter.mu_min_pct) ? d.src.converter.mu_min_pct : null;
  // The curves end at the catalog graphs, or go further when an excursion does (extrapolated).
  const micro = isMicrometals(d.src.design);
  const rangeText =
    d.hMax > FIT_H_MAX_OE
      ? `The fits are drawn to ${val(d.hMax)} Oe, as an excursion in this report reaches ${u(f(d.hTop, 0), 'Oe')}; ` +
        (micro
          ? `above ${val(FIT_H_MAX_OE)} Oe, the end of the catalog graphs (printed p.26), they are extrapolated: the catalog fit holds on the graph range only (p.28).`
          : 'the material data gives no H range for the fits.')
      : micro
        ? `The fits are drawn up to ${val(FIT_H_MAX_OE)} Oe, the end of the catalog graphs (printed p.26); the catalog fit holds on that range only (p.28).`
        : `The fits are drawn up to ${val(FIT_H_MAX_OE)} Oe.`;
  for (const x of d.waves) {
    const w = x.w;
    // An iteration that ran away leaves no finite peak: there is no waveform to draw.
    if (![w.ipk, w.ivalley, w.peak?.mu_pct, w.valley?.mu_pct].every(finite) || !w.i_a.every(finite)) {
      out.push(
        missingFigure(
          doc,
          `No waveform: the solution of this point has no finite peak current (${solverText(x.sol, d.src.opts).toLowerCase()}).`,
          `Inductor current and DC-bias excursion, ${pointCaption(x)}.`,
        ),
      );
      continue;
    }
    out.push(
      chart(
        doc,
        () => waveformOption(reportPalette, w, false),
        340,
        `Inductor current and voltage, ${x.name}`,
        `Inductor current iL (solid, left axis) and voltage vL (dashed, right axis), ${pointCaption(x)}: ` +
          `D ${f(w.duty, 3)}, ton ${u(f(w.ton_us, 2), 'µs')}, period ${u(f(w.period_us, 2), 'µs')}. Ideal CCM waveform built from the solution of the point.`,
      ),
      chart(
        doc,
        () => biasOption(reportPalette, fits, w, muMin, false),
        380,
        `DC-bias excursion, ${x.name}`,
        `DC-bias excursion, ${pointCaption(x)}: %µ from ${u(f(w.valley.mu_pct, 1), '%')} at the valley to ${u(f(w.peak.mu_pct, 1), '%')} ` +
          `at the peak current (shaded band${muMin !== null ? `; the limit line is %µ min ${u(val(muMin), '%')}` : ''}). ` +
          rangeText,
      ),
    );
  }
  if (!d.waves.length) out.push(html`<p class="muted">No reference point lies in the range of this converter: no waveform and no DC-bias excursion.</p>`);
  return html`${out}`;
}

// ---------------------------------------------------------------------------------------------
// Notes, method, sources

function notesPart(d: ReportData): Html {
  const t = String(d.src.notes ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\s+$/, '');
  return t.trim() ? html`<div class="notes">${t}</div>` : html`<p class="muted">No notes.</p>`;
}

/** Seed current of the solver. */
function seedText(o: SolveOptions): string {
  return o.seed?.kind === 'l0' ? 'IL + ΔI(L0) / 2' : o.seed?.kind === 'ipk' ? u(val(o.seed.value), 'A') : 'IL · (1 + K / 2) with the K limit';
}

/** Model equations as documented in the README (Model). */
function modelRows(d: ReportData): [Part, Part][] {
  const dz = d.src.design;
  const fit = dz.material?.dc_bias?.find((x) => x.id === dz.bias_fit) ?? dz.material?.dc_bias?.[0];
  const mult = finite(dz.mu_factor) && Math.abs(dz.mu_factor - 1) > 1e-9 ? `, times the %µ multiplier ${val(dz.mu_factor)}` : '';
  const bias =
    fit?.model === 'inverse_power'
      ? ['DC bias (part datasheet fit)', `%µ = 1 / (a + b·H^c) + d${mult}`]
      : fit?.model === 'rational_sqrt'
        ? ['DC bias (catalog fit)', `%µ = √((a + cH + eH²) / (1 + bH + dH²))${mult}`]
        : ['DC bias', `${fit ? fitFormula(fit.label) || fit.model : NONE}${mult}`];
  const loss =
    dz.material?.core_loss?.model === 'steinmetz'
      ? 'P [mW/cm³] = k·f^α·B^β (B = Bpk [G], f [Hz])'
      : 'P [mW/cm³] = f / (a/B³ + b/B^2.3 + c/B^1.65) + d·B²·f² (B = Bpk [G], f [Hz])';
  const th = dz.material?.thermal;
  const rows: [Part, Part][] = [
    ['Magnetizing force', 'H [Oe] = 0.4·π·N·I / le [cm]'],
    [bias[0], bias[1]],
    ['Inductance', 'L0 = AL·N², Leff = L0·%µ/100'],
    ['Buck (Vin ≥ Vout)', 'IL = Iout, D = Vout/Vin, ΔI = (Vin − Vout)·D / (fsw·L)'],
    ['Boost (Vin < Vout)', 'Pout = Vout·min(Iout, Pmax/Vout), IL = Pout/(η·Vin), D = 1 − Vin/Vout, ΔI = Vin·D / (fsw·L)'],
    [
      'Peak current',
      d.src.opts.iterate
        ? 'Ipk = IL + ΔI/2, iterated with L(Ipk) until Leff changes less than the tolerance'
        : `Ipk = the seed (${seedText(d.src.opts)}); H, %µ and L at that Ipk, ΔI with that L; first step only, not iterated`,
    ],
    ['Ripple ratio', 'point K = ΔI / IL; mode K = ΔI max / IL max over the mode (TPS55289)'],
    ['Flux swing', 'ΔB [G] = V·ton·10⁸ / (N·Ae [cm²]), Bpk = ΔB/2'],
    ['Core loss', loss + (dz.ac_loss ? '; the B²f² (eddy) term times 2/(π²·D·(1 − D)) for the triangular flux' : '')],
    [
      'Copper',
      'Rdc = ρ(T)·N·MLT / A_cu with ρ(T) = 1.7241·10⁻⁸ Ω·m·(1 + 0.00393·(T − 20 °C)), Irms² = IL² + ΔI²/12, ' +
        (dz.ac_loss ? 'P = Rdc·(IL² + (Rac/Rdc)·ΔI²/12) with Rac/Rdc from Dowell for the layers in the hole at fsw, ' : 'P = Rdc·Irms², ') +
        (dz.cu_temp_auto ? 'T = ambient + ΔT (solved per point)' : `T = ${val(dz.cu_temp_c)} °C (fixed)`),
    ],
    [
      'Temperature rise',
      (th && finite(th.factor) && finite(th.exponent)
        ? `ΔT [°C] = ${th.factor === 1 ? '' : `${val(th.factor)}·`}(P [mW] / SA [cm²])^${val(th.exponent)}`
        : 'ΔT [°C] = (P [mW] / SA [cm²])^0.833') + ', core temperature = ambient + ΔT',
    ],
  ];
  if (dz.stack > 1)
    rows.push([
      'Stacked cores',
      'n identical cores multiply AL, Ae, Ve and HT by n; le, OD and ID stay; MLT = MLT₁ + 2·HT₁·(n − 1), SA = SA₁ + π·(OD + ID)·HT₁·(n − 1)',
    ]);
  return rows;
}

function coefficients(o: unknown): string {
  if (!o || typeof o !== 'object') return NONE;
  const s = Object.entries(o as Record<string, unknown>)
    .filter(([k, v]) => !['id', 'label', 'model', 'source'].includes(k) && finite(v))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k} = ${coef(v as number)}`)
    .join(', ');
  return s || NONE;
}

function method(doc: Doc, d: ReportData): Html {
  const o = d.src.opts;
  const modes = modesOf(d.L);
  const counts = modes.map((e) => `${e.points} ${e.mode}`).join(' and ');
  const mat = d.src.design.material;
  const coefRows: Part[][] = [
    ...(mat?.dc_bias ?? []).map((x): Part[] => [
      `DC-bias fit, ${lowerFirst(fitName(x.label, x.id))}${x.id === d.src.design.bias_fit ? ' (in use)' : ''}`,
      modelForm(x.model),
      coefficients(x),
    ]),
    ['Core loss', modelForm(mat?.core_loss?.model), coefficients(mat?.core_loss)],
    ['Temperature rise', 'Power law', mat?.thermal ? `factor = ${coef(mat.thermal.factor)}, exponent = ${coef(mat.thermal.exponent)}` : NONE],
  ];
  // Limits of the model, from the data of this material and part.
  const dz = d.src.design;
  const micro = isMicrometals(dz);
  const spread = curveSpread(dz);
  const partTol = finite(dz.core?.al_tol_pct) && dz.core.al_tol_pct > 0 ? dz.core.al_tol_pct : null;
  const measured = finite(dz.al_override_nh) && dz.al_override_nh > 0;
  const agingC = mat?.thermal?.aging_c;
  const aging = finite(agingC)
    ? `thermal aging (shown as information from ${u(val(agingC), '°C')})`
    : 'thermal aging (no threshold in the material data)';
  return html`<p>Datasheet models are evaluated at operating points; this is not a time-domain simulation. For each point the
inductor current follows from the converter equations, the peak current from ${o.iterate ? 'IL + ΔI/2' : 'the seed current'}, the magnetizing force from the peak current
and the inductance from the DC-bias curve of the material.
${o.iterate
  ? `The peak current is iterated with L(Ipk) until Leff changes less than ${u(val(o.tol * 100), '%')}.`
  : 'Only the first step from the seed current is evaluated (report method).'}
Losses and the temperature rise follow from the flux swing, the core-loss formula of the material and Rdc.
${d.src.design.cu_temp_auto
  ? `The copper runs at ambient + rise: Rdc and the rise are solved together at each point (fixed-point iteration from the ambient, ${u(val(d.src.converter.t_amb_c), '°C')}). ` +
    'A point whose rise has no finite value or does not settle within 100 steps has no steady state in the model: it has no temperature value and fails the rise check.'
  : `Rdc is taken at a fixed ${u(val(d.src.design.cu_temp_c), '°C')}.`}
The core runs at ambient + rise.</p>
<p>The acceptance checks take the worst case over the Vin–Vout range at full load${counts ? ` (${counts} points` : ''}${counts ? ', including the reference points)' : ''}.
The ripple limit applies to mode K = ΔI max / IL max over the whole range of a mode (TPS55289 definition); the point K = ΔI / IL
of a single operating point is information only.</p>
${kvTable(doc, 'Model equations', modelRows(d))}
<h3>Limits of the model</h3>
<ul>
<li>This is not a time-domain simulation. Datasheet models are evaluated at operating points.</li>
<li>The %µ curve is a nominal fit without production spread${spread ? ` (${spread.range}, ${spread.src})` : ''}. The %µ multiplier gives a simple worst case.</li>
<li>AL has a production tolerance${partTol !== null ? ` of ±${val(partTol)} % for this part` : ''}${micro ? ' (catalog printed p.4)' : ''}. The checks use the AL tolerance set in the design, ${u(signed(dz.al_tol_pct, 1), '%')}${measured ? `, on the measured AL of ${u(val(dz.al_override_nh), 'nH/N²')}` : ''}.</li>
${micro ? html`<li>The catalog fit holds on the range of the catalog graphs, 1 to ${val(FIT_H_MAX_OE)} Oe (printed p.26-28).</li>` : ''}
<li>The core-loss formula is given for sine excitation (about 15 % tolerance).${dz.ac_loss ? ' The eddy-current term is corrected for the triangular flux and the duty cycle; the hysteresis term is not.' : ' With the triangular flux of a converter it is an approximation.'}</li>
<li>Not modelled: permeability against temperature and AC flux, ${aging}, ${dz.ac_loss ? 'the stray field of the core in the winding' : 'AC resistance of the winding (the skin depth is shown)'}, DCM. Vin = Vout has zero ripple in this model.</li>
</ul>
${table(doc, `Material model of ${mat?.name ?? 'the material'} (coefficients as stored in the data file)`, [{ h: 'Model', w: '30%' }, { h: 'Form', w: '16%' }, { h: 'Coefficients' }], coefRows, 'coef')}`;
}

const SYMBOLS: Record<string, string> = { al: 'AL', le: 'le', ae: 'Ae', ve: 'Ve', wa: 'WA', sa: 'SA', mlt: 'MLT', od: 'OD', id: 'ID', ht: 'HT' };

/** Readable name of a source key: 'le_ae_ve' -> 'le, Ae, Ve', 'winding_table' -> 'Winding table'. */
function sourceKey(k: string): string {
  const plain: string[] = [];
  const syms: string[] = [];
  for (const w of k.split(/[_\s]+/).filter(Boolean)) {
    const lw = w.toLowerCase();
    if (SYMBOLS[lw]) syms.push(SYMBOLS[lw]);
    else if (lw !== 'nh') plain.push(lw);
  }
  const p = plain.length ? capital(plain.join(' ')) : '';
  return [p, syms.join(', ')].filter(Boolean).join(', ') || k;
}

function sources(doc: Doc, d: ReportData): Html {
  const dz = d.src.design;
  const core = dz.core;
  const mat = dz.material;
  const group = (title: string): GroupRow => groupRow(title, 2);
  const rows: (Part[] | GroupRow)[] = [];
  const coreSrc = Object.entries(core?.sources ?? {}).filter(([, v]) => String(v ?? '').trim());
  rows.push(group(`Core ${core.id}`));
  if (coreSrc.length) for (const [k, v] of coreSrc) rows.push([sourceKey(k), pretty(v)]);
  else rows.push(['Data', 'No sources in the data file']);
  rows.push(group(`Material ${mat?.name ?? ''}`));
  const matStart = rows.length;
  for (const x of mat?.dc_bias ?? [])
    if (x.source) rows.push([`DC-bias fit, ${lowerFirst(fitName(x.label, x.id))}${x.id === dz.bias_fit ? ' (in use)' : ''}`, pretty(x.source)]);
  if (mat?.dc_bias_check?.source) rows.push([`DC-bias check at ${u(val(mat.dc_bias_check.h_oe), 'Oe')}`, pretty(mat.dc_bias_check.source)]);
  if (mat?.core_loss?.source) rows.push(['Core-loss model', pretty(mat.core_loss.source)]);
  const lossChecks = [mat?.core_loss_check, ...(((mat as unknown as Record<string, unknown>)?.core_loss_checks as unknown[]) ?? [])];
  for (const x of lossChecks) {
    const lc = x as { bpk_g?: number; f_hz?: number; source?: string } | null | undefined;
    if (lc?.source) rows.push([`Core-loss check at ${u(val(lc.bpk_g), 'G')}, ${u(val((lc.f_hz ?? NaN) / 1000), 'kHz')}`, pretty(lc.source)]);
  }
  if (mat?.thermal?.source) rows.push(['Temperature-rise model', pretty(mat.thermal.source)]);
  if (rows.length === matStart) rows.push(['Data', 'No sources in the data file']);
  rows.push(group('Converter'));
  if (d.src.converter.topology === 'fsbb')
    rows.push(['Switch states', 'TI TPS55289 datasheet (SLVSGA9A), section 7.3.11. The names S1 to S4 are this tool\'s: S1 and S2 the buck leg, S3 and S4 the boost leg']);
  rows.push([
    'Converter equations',
    'TI TPS55289 datasheet (SLVSGA9A), section 8.2.2.3, equations 9 to 13, printed p.34-35: IL, ideal duty cycle, ripple ΔI and peak current',
  ]);
  rows.push(['Ripple ratio K', 'TI TPS55289 datasheet, printed p.34-35: ripple as a share of the highest average inductor current of the mode']);
  if (finite(mat?.thermal?.aging_c) && mat?.thermal?.aging_source) rows.push(['Thermal aging threshold', pretty(mat.thermal.aging_source)]);
  rows.push([
    'Default ΔT, %µ minimum and ambient',
    'Micrometals T-series catalog, inductor design software defaults, printed p.37 (PDF p.39). The K defaults follow TPS55289 printed p.35; J and OCP are this tool\'s defaults',
  ]);

  const dc = d.dataChecks.map((x): Part[] => [
    pretty(x.label),
    finite(x.model) ? sig(x.model, 4) : NONE,
    finite(x.reference) ? sig(x.reference, 4) : NONE,
    unitText(x.unit),
    u(signed(x.deviation_pct, 1), '%'),
    pretty(x.source),
  ]);
  return html`${table(doc, 'Data sources with page references', [{ h: 'Item', w: '30%' }, { h: 'Source' }], rows, 'sources')}
${dc.length
  ? table(
      doc,
      'Model against the reference values of the data files (engine data checks)',
      [{ h: 'Check', w: '27%' }, { h: 'Model', num: true }, { h: 'Reference', num: true }, { h: 'Unit' }, { h: 'Deviation', num: true }, { h: 'Source', w: '33%' }],
      dc,
      'dc',
    )
  : ''}`;
}

/** Disclaimer of a report: what the results are verified against for this part. */
function disclaimer(d: ReportData): string {
  const id = String(d.src.design.core?.id ?? '');
  const scope =
    id === 'T90-26'
      ? 'Results are verified against the hand calculations and the datasheet of this core (T90-26).'
      : `Results are verified only for the T90-26 core; ${id || 'this part'} uses the same models with its catalog data.`;
  return `Calculation aid, not an engineering approval. ${scope} Check against the datasheet and measurements. ` +
    'Not affiliated with Micrometals or Texas Instruments.';
}

// ---------------------------------------------------------------------------------------------
// Style sheet

function styleSheet(footLeft: string, footRight: string): Html {
  return new Html(`
@page {
  size: A4;
  margin: 14mm;
  @bottom-left { content: ${cssString(footLeft)}; font: 7.5pt Arial, Helvetica, sans-serif; color: #555555; }
  @bottom-right { content: ${cssString(footRight)} "Page " counter(page) " of " counter(pages); font: 7.5pt Arial, Helvetica, sans-serif; color: #555555; }
}
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; background: #ffffff; color: #111111; font: 9.5pt/1.45 Arial, Helvetica, "Liberation Sans", sans-serif; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
.sheet { max-width: 182mm; margin: 0 auto; }
@media screen {
  body { background: #e6e5e1; padding: 8mm 3mm; }
  .sheet { max-width: 210mm; padding: 14mm; background: #ffffff; box-shadow: 0 1px 2px #00000024, 0 8px 28px #00000014; }
}
@media print { .screen { display: none; } }
.screen { margin: 0 0 6mm; padding: 2mm 3mm; border: 0.6pt solid #cfcec9; background: #f7f6f3; color: #444444; font-size: 8.5pt; }
.mast { display: flex; align-items: center; justify-content: space-between; gap: 6mm; padding-bottom: 2.5mm; border-bottom: 1.6pt solid #111111; }
.brand { display: flex; align-items: center; gap: 2mm; font-weight: 700; font-size: 10pt; }
.logo { display: block; }
.kind { color: #444444; font-size: 9.5pt; }
h1 { margin: 7mm 0 1.5mm; font-size: 22pt; line-height: 1.15; font-weight: 700; overflow-wrap: anywhere; }
.subtitle { margin: 0 0 6mm; font-size: 10.5pt; color: #333333; }
.meta { display: grid; grid-template-columns: 1fr 1fr; column-gap: 8mm; margin: 0 0 7mm; border-top: 0.5pt solid #c9c8c3; }
.meta > div { display: grid; grid-template-columns: 24mm 1fr; column-gap: 3mm; padding: 1.4mm 0; border-bottom: 0.5pt solid #c9c8c3; }
.meta > .wide { grid-column: 1 / -1; }
.meta dt { color: #555555; }
.meta dd { margin: 0; }
.path { font-family: Consolas, "Courier New", monospace; font-size: 8.5pt; overflow-wrap: anywhere; }
section.brk { break-before: page; }
h2 { display: flex; align-items: baseline; gap: 3mm; margin: 9mm 0 4mm; padding-bottom: 1.6mm; font-size: 13pt; line-height: 1.2; border-bottom: 0.9pt solid #111111; break-after: avoid; page-break-after: avoid; }
section.brk > h2 { margin-top: 0; }
h2 .no { min-width: 5mm; }
h3 { margin: 5mm 0 2mm; font-size: 10.5pt; break-after: avoid; page-break-after: avoid; }
p { margin: 0 0 2.5mm; }
.muted { color: #555555; }
.note { margin: -3mm 0 4mm; font-size: 8.5pt; color: #333333; }
.missing { margin: 0; padding: 8mm 4mm; text-align: center; color: #555555; }
ul { margin: 0 0 4mm; padding-left: 5mm; }
li { margin: 0 0 1.2mm; }
table { width: 100%; border-collapse: collapse; margin: 0 0 5mm; font-size: 8.5pt; line-height: 1.35; font-variant-numeric: tabular-nums; }
caption { caption-side: top; text-align: left; padding: 0 0 1.6mm; font-weight: 400; color: #222222; break-inside: avoid; page-break-inside: avoid; break-after: avoid; page-break-after: avoid; }
.no { font-weight: 700; color: #111111; }
caption .no, figcaption .no { margin-right: 0.8mm; }
th, td { padding: 1.05mm 1.8mm; text-align: left; vertical-align: top; border-bottom: 0.5pt solid #d6d5d0; }
thead th { background: #efeee9; border-top: 0.9pt solid #111111; border-bottom: 0.9pt solid #111111; font-weight: 700; vertical-align: bottom; }
table > tbody:last-child > tr:last-child > th, table > tbody:last-child > tr:last-child > td { border-bottom: 0.9pt solid #111111; }
thead { display: table-header-group; break-after: avoid; page-break-after: avoid; }
tr { break-inside: avoid; page-break-inside: avoid; }
table.keep, tbody.keep { break-inside: avoid; page-break-inside: avoid; }
.num { text-align: right; white-space: nowrap; }
table.kv { table-layout: fixed; }
table.kv > tbody:first-of-type > tr:first-child > th, table.kv > tbody:first-of-type > tr:first-child > td { border-top: 0.9pt solid #111111; }
table.kv th { width: 43%; font-weight: 400; color: #444444; }
table.kv td { overflow-wrap: anywhere; }
tr.group > th { padding-top: 1.8mm; background: #f6f5f1; font-weight: 700; color: #111111; }
thead .sub { font-weight: 400; color: #333333; }
.cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: 7mm; align-items: start; }
.verdict { margin: 0 0 5mm; padding: 2.8mm 3.5mm; border: 0.6pt solid #d6d5d0; border-left: 2mm solid #555555; break-inside: avoid; }
.verdict strong { font-size: 11pt; }
.verdict.ok { border-left-color: #1d7a3e; }
.verdict.ok strong { color: #1d7a3e; }
.verdict.bad { border-left-color: #c0392b; }
.verdict.bad strong { color: #c0392b; }
.res { font-weight: 700; }
.res.ok { color: #1d7a3e; }
.res.bad { color: #c0392b; }
.res.info { font-weight: 400; color: #555555; }
.cnotes { margin: -2mm 0 5mm; break-inside: avoid; }
.cnotes p { margin: 0 0 1.5mm; padding: 1.6mm 3mm; border-left: 0.9pt solid #1a5a94; background: #f4f7fa; }
.ubar { position: relative; display: inline-block; width: 15mm; height: 2mm; margin-right: 1.6mm; vertical-align: -0.1mm; background: #e8e7e2; }
.ubar .fill { position: absolute; left: 0; top: 0; bottom: 0; background: #1d7a3e; }
.ubar .fill.bad { background: #c0392b; }
.ubar .mark { position: absolute; left: 80%; top: -0.6mm; bottom: -0.6mm; width: 0.35mm; background: #111111; }
.utxt { display: inline-block; min-width: 9mm; text-align: right; white-space: nowrap; }
table.checks td:nth-child(5) { white-space: nowrap; }
.sw { display: inline-block; width: 3.1mm; height: 3.1mm; margin-right: 1mm; vertical-align: -0.45mm; border: 0.5pt solid #555555; }
figure { margin: 0 0 6mm; break-inside: avoid; page-break-inside: avoid; }
figure .art { display: flex; justify-content: center; border: 0.5pt solid #d6d5d0; }
figure.schematic .art, figure.drawing .art { padding: 1.5mm 0; }
figure svg { display: block; max-width: 100%; height: auto; }
figcaption { margin-top: 1.8mm; font-size: 8.5pt; color: #222222; }
.notes { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0 0 4mm; padding: 2.5mm 3.5mm; border-left: 0.9pt solid #111111; background: #f6f5f2; }
.end { margin: 7mm 0 0; break-inside: avoid; page-break-inside: avoid; }
.disclaimer { padding: 3mm 3.5mm; border: 0.9pt solid #111111; }
.disclaimer h3 { margin: 0 0 1.5mm; }
.disclaimer p { margin: 0; }
.colophon { margin: 4mm 0 0; font-size: 8pt; color: #555555; }
`);
}

// ---------------------------------------------------------------------------------------------
// Document

function render(d: ReportData): string {
  const doc = new Doc();
  const s = d.src;
  const name = String(s.projectName ?? '').trim() || 'Untitled';
  const short = [...name].length > 60 ? `${[...name].slice(0, 59).join('')}…` : name;
  const top = titleBlock(d);
  // The summary fills the first page; the other sections follow on, kept whole where it matters
  // (figures, short tables, a heading with what follows it).
  const sections = [
    section(1, 'Summary', summary(doc, d)),
    section(2, 'Inductor design', design(doc, d), true),
    section(3, 'Converter', converter(doc, d)),
    section(4, 'Operating points', operatingPoints(doc, d)),
    section(5, 'Mode envelope', envelope(doc, d)),
    section(6, 'Charts', charts(doc, d)),
    section(7, 'Notes', notesPart(d)),
    section(8, 'Method and limits', method(doc, d)),
    section(
      9,
      'Sources',
      html`${sources(doc, d)}<div class="end"><div class="disclaimer"><h3>Disclaimer</h3><p>${disclaimer(d)}</p></div>
<p class="colophon">Made with Toroid Designer ${s.version} (${s.engine} engine) on ${stamp(s.date)}.</p></div>`,
    ),
  ];
  const page = html`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<meta name="generator" content="Toroid Designer ${s.version}"/>
<title>${name}: inductor design report</title>
<style>${styleSheet(`${short} · inductor design report · ${stamp(s.date)}`, `Toroid Designer ${s.version} · `)}</style>
</head>
<body>
<main class="sheet">
<p class="screen">Print this report or save it as a PDF with Ctrl+P (A4 portrait; the page sets its own margins and page numbers).</p>
${top}
${sections}
</main>
</body>
</html>
`;
  return wellFormed(page.s);
}

/**
 * Drops control characters other than tab and line breaks (pasted notes, file names) and
 * replaces unpaired surrogates, so the file is valid UTF-8 text that also parses as XML.
 */
function wellFormed(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '�');
}
