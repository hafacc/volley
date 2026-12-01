<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";

  // A labelled text input with an optional note under it.
  let {
    label,
    note = "",
    value = $bindable(""),
    ...rest
  }: Omit<HTMLInputAttributes, "value"> & {
    label: string;
    note?: string;
    value?: string;
  } = $props();
</script>

<label class="flex flex-col gap-1.5">
  <span class="font-semibold">{label}</span>
  <input
    class="h-12 rounded-2xl border border-line bg-sunk px-4 text-[1.0625rem] text-ink placeholder:text-faint focus:border-rose focus:outline-none disabled:opacity-50"
    bind:value
    {...rest}
  >
  {#if note}
    <span class="text-sm text-muted">{note}</span>
  {/if}
</label>
