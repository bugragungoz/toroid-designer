<script lang="ts">
  let {
    label,
    value = $bindable(),
    unit = '',
    min,
    max,
    step = 1,
    slider = true,
    digits,
    hint = '',
    disabled = false,
    bare = false,
  }: {
    label: string;
    value: number;
    unit?: string;
    min: number;
    max: number;
    step?: number;
    slider?: boolean;
    digits?: number;
    hint?: string;
    disabled?: boolean;
    /** Only the input box, for two values on one line. */
    bare?: boolean;
  } = $props();

  const dec = $derived(digits ?? Math.max(0, -Math.floor(Math.log10(step) + 1e-9)));
  let text = $state('');
  let editing = $state(false);

  $effect(() => {
    if (!editing) text = Number.isFinite(value) ? (+value.toFixed(dec + 2)).toString() : '';
  });

  function commit() {
    const v = parseFloat(text.replace(',', '.'));
    if (Number.isFinite(v)) value = v;
    editing = false;
  }
</script>

<div class="field" class:disabled class:bare title={hint}>
  <div class="row">
    {#if !bare}<span class="label">{label}</span>{/if}
    <span class="input">
      <input
        type="text"
        inputmode="decimal"
        aria-label={unit ? `${label} (${unit})` : label}
        bind:value={text}
        {disabled}
        onfocus={() => (editing = true)}
        onblur={commit}
        onkeydown={(e) => {
          if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const d = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
            value = +(value + d).toFixed(dec + 3);
            editing = false;
          }
        }}
      />
      {#if unit}<span class="unit">{unit}</span>{/if}
    </span>
  </div>
  {#if slider}
    <input
      class="range"
      type="range"
      aria-label={`${label} slider`}
      {min}
      {max}
      {step}
      {disabled}
      value={value}
      oninput={(e) => (value = +(e.currentTarget as HTMLInputElement).value)}
    />
  {/if}
</div>

<style>
  .field {
    padding: 5px 0 3px;
  }
  .bare {
    padding: 0;
  }
  .bare input[type='text'] {
    width: 52px;
  }
  .bare .unit {
    min-width: 0;
  }
  .disabled {
    opacity: 0.45;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .label {
    font-size: 12.5px;
    color: var(--fg-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .input {
    display: flex;
    align-items: center;
    background: var(--input);
    border: 1px solid var(--line);
    border-radius: var(--r-field);
    padding: 0 6px 0 0;
    flex: 0 0 auto;
  }
  .input:focus-within {
    border-color: var(--muted);
  }
  input[type='text'] {
    width: 74px;
    background: transparent;
    border: 0;
    outline: none;
    color: var(--fg);
    font: 12.5px var(--mono);
    text-align: right;
    padding: 4px 6px;
  }
  .unit {
    font: 11px var(--mono);
    color: var(--muted);
    min-width: 30px;
  }
  .range {
    width: 100%;
    margin: 6px 0 2px;
  }
</style>
