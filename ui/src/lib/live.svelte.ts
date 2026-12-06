// Live results of the working design, shared by the header, the sidebar and the overview.
// App.svelte runs the engine queries and writes them here; other components only read.

import type { LossSummary, WindingLayout } from './types';

export const live = $state({
  /** `losses` of the working design: reference points, envelope, winding and the checks. */
  losses: null as LossSummary | null,
  /** `winding_layout` of the working design. */
  layout: null as WindingLayout | null,
  error: null as string | null,
  busy: false,
});

/** Pass / fail summary of the acceptance checks. */
export function verdict(): { total: number; failed: number; failing: string[] } | null {
  const all = live.losses?.checks;
  if (!all) return null;
  // Acceptance checks only: information rows always pass and are not counted.
  const c = all.filter((x) => x.rule !== 'info');
  const f = c.filter((x) => !x.pass);
  return { total: c.length, failed: f.length, failing: f.map((x) => x.label) };
}
