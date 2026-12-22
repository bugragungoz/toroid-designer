// Number formatting and CSV helpers (presentation only).

export function fx(v: number | null | undefined, digits = 3): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '-';
  if (!Number.isFinite(v)) return v > 0 ? 'inf' : '-inf';
  return v.toFixed(digits);
}

/** Ohm to milliohm. The engine sends an infinite resistance (wire of zero diameter) as null,
 *  which must not read as 0 mΩ: null gives NaN, which the formatters print as '-'. */
export function milli(v: number | null | undefined): number {
  return v === null || v === undefined ? NaN : v * 1e3;
}

/** Significant-digit formatting without exponent for typical engineering ranges. */
export function sig(v: number | null | undefined, n = 4): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '-';
  if (!Number.isFinite(v)) return v > 0 ? 'inf' : '-inf';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e6 || a < 1e-4) return v.toExponential(n - 1);
  const d = Math.max(0, n - 1 - Math.floor(Math.log10(a)));
  return v.toFixed(Math.min(d, 8));
}

export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(+v.toPrecision(10)) : '';
  const s = String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n') + '\r\n';
}

/** Voltage in mV as text with a fitting unit. */
export function volts(mv: number | null | undefined): string {
  if (mv === null || mv === undefined || !Number.isFinite(mv)) return '-';
  return Math.abs(mv) < 1 ? `${sig(mv * 1000, 3)} µV` : `${sig(mv, 3)} mV`;
}

export function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Whole turns of a winding-table value, as the engine's full-winding check counts them
 *  (242.98 allows 242 passes, not 243). */
export function wholeTurns(v: number | null | undefined): number | null {
  return v === null || v === undefined || !Number.isFinite(v) ? null : Math.floor(v + 1e-6);
}

/** A value for a chart. The engine sends an infinite value (a point without a steady state) as
 *  null, which arithmetic turns into 0 and `toFixed` cannot format; NaN leaves a gap instead. */
export function plotted(v: number | null | undefined, scale = 1, digits?: number): number {
  if (v === null || v === undefined || !Number.isFinite(v)) return NaN;
  const x = v * scale;
  return digits === undefined ? x : +x.toFixed(digits);
}

/** "22–40" or "10, 12, 14–16": a sorted list of whole numbers with runs as ranges. */
export function runs(ns: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < ns.length; ) {
    let j = i;
    while (j + 1 < ns.length && ns[j + 1] === ns[j] + 1) j++;
    out.push(j > i ? `${ns[i]}–${ns[j]}` : String(ns[i]));
    i = j + 1;
  }
  return out.join(', ');
}

/** Limit comparison with the engine's rounding tolerance (5e-4 relative). */
export function within(v: number, limit: number): boolean {
  return v <= limit * (1 + 5e-4);
}
