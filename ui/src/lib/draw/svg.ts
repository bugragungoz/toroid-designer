// Shared helpers for the SVG drawings (core preview, schematic). Pure functions without DOM
// access: the same string is shown in the app ({@html}), exported as SVG / PNG and embedded in
// the HTML report. Every text that can come from data files or user input goes through esc().

import type { Palette } from '../chart';

/** A finished drawing: standalone SVG markup and its natural size in px. */
export interface Drawing {
  svg: string;
  w: number;
  h: number;
}

const ENT: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escapes text for SVG / HTML element content and attribute values. */
export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ENT[c]);
}

/** Coordinate or length for SVG attributes (at most 2 decimals). */
export function n(v: number): string {
  return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : '0';
}

/** Monospace stack for numbers in drawings. */
export const MONO = "'JetBrains Mono', Consolas, monospace";

/** Root element: viewBox in px, optional solid background (palette bg), base font from the palette. */
export function svgRoot(w: number, h: number, body: string, p: Palette, label: string): string {
  const bg = p.bg && p.bg !== 'transparent' ? `<rect width="${n(w)}" height="${n(h)}" fill="${esc(p.bg)}"/>` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(w)} ${n(h)}" width="${n(w)}" height="${n(h)}" ` +
    `font-family="${esc(p.font)}" font-size="${p.fs}" fill="${esc(p.fg)}" role="img" aria-label="${esc(label)}">` +
    `<title>${esc(label)}</title>${bg}${body}</svg>`
  );
}
