<script lang="ts">
  import { exportFile } from '../lib/export';
  import { toCsv, csvCell } from '../lib/format';
  import { notify } from '../lib/notify.svelte';

  type Cell = string | number | null | { text: string; cls?: string; raw?: unknown };

  let {
    title,
    header,
    rows,
    csvRows,
    csvHeader,
    compact = false,
    highlight = -1,
  }: {
    title: string;
    header: string[];
    rows: Cell[][];
    /** Raw values for CSV (defaults to the displayed text). */
    csvRows?: unknown[][];
    /** CSV column names when the raw rows have other columns than the table. */
    csvHeader?: string[];
    compact?: boolean;
    highlight?: number;
  } = $props();

  function text(c: Cell): string {
    if (c === null || c === undefined) return '';
    if (typeof c === 'object') return c.text;
    return String(c);
  }
  function cls(c: Cell): string {
    return c && typeof c === 'object' ? (c.cls ?? '') : '';
  }

  async function exportCsv() {
    const data =
      csvRows ?? rows.map((r) => r.map((c) => (c && typeof c === 'object' ? (c.raw ?? c.text) : c)));
    const path = await exportFile(title, 'csv', toCsv(csvHeader ?? header, data));
    if (path) notify(`Saved ${path}`);
  }
  void csvCell;
</script>

<section class="tbl">
  <header>
    <h3>{title}</h3>
    <button class="ghost" onclick={exportCsv}>CSV</button>
  </header>
  <div class="scroll">
    <table class:compact>
      <thead>
        <tr>{#each header as h}<th>{h}</th>{/each}</tr>
      </thead>
      <tbody>
        {#each rows as r, i}
          <tr class:hl={i === highlight}>
            {#each r as c, j}<td class={cls(c)} class:first={j === 0}>{text(c)}</td>{/each}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</section>

<style>
  .tbl {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--r-box);
    padding: 10px 12px;
    min-width: 0;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 6px;
  }
  h3 {
    margin: 0;
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  .scroll {
    overflow: auto;
    max-height: 520px;
  }
  table {
    border-collapse: collapse;
    width: 100%;
    font: 12.5px var(--mono);
  }
  th {
    position: sticky;
    top: 0;
    background: var(--panel);
    text-align: right;
    font: 500 11.5px var(--sans);
    color: var(--muted);
    padding: 6px 8px;
    border-bottom: 1px solid var(--line);
    white-space: nowrap;
  }
  td {
    text-align: right;
    padding: 5px 8px;
    border-bottom: 1px solid var(--line-2);
    white-space: nowrap;
    color: var(--fg);
  }
  th:first-child,
  td.first {
    text-align: left;
  }
  td.first {
    font-family: var(--sans);
    color: var(--fg-2);
  }
  .compact td,
  .compact th {
    padding: 3px 8px;
  }
  tr.hl td {
    background: var(--hl);
  }
  td.pass {
    color: var(--ok);
  }
  td.fail {
    color: var(--bad);
  }
  td.dim {
    color: var(--muted);
  }
  td.best {
    color: var(--accent-ink);
    font-weight: 600;
  }
</style>
