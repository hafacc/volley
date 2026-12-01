<script lang="ts">
  import type { Snippet } from "svelte";
  import TurnMark from "./turn-mark.svelte";

  // A link or chat that can't go anywhere: nobody's move.
  let { heading, children }: { heading: string; children?: Snippet } = $props();
</script>

<div class="flex flex-col gap-4 pt-10">
  <TurnMark turn="none" label="Nobody's move" />
  <h1 class="font-display text-[1.875rem] leading-tight">{heading}</h1>
  {#if children}
    <div class="flex flex-col gap-4 text-muted">{@render children()}</div>
  {/if}
</div>
