<script lang="ts">
  /** Whose move it is: yours, theirs, paused for a settings change, or nobody's. */
  type Turn = "mine" | "theirs" | "held" | "none";

  // Two upright bars, them on the left and you on the right, the sides your
  // messages sit on. The one who moves next stands tall: rosé for you, ink
  // for them. A pending settings change stands both at half height, a pause.
  // Without a label it is decoration beside text that already says it.
  let {
    turn,
    label,
    size = "regular",
  }: { turn: Turn; label?: string; size?: "small" | "regular" } = $props();

  const theirs = $derived(
    turn === "theirs"
      ? "h-full bg-ink"
      : turn === "held"
        ? "h-3/5 bg-muted"
        : "h-1/4 bg-line",
  );
  const mine = $derived(
    turn === "mine"
      ? "h-full bg-rose"
      : turn === "held"
        ? "h-3/5 bg-muted"
        : "h-1/4 bg-line",
  );
  const box = $derived(size === "small" ? "h-4 gap-[3px]" : "h-6 gap-1");
  // Bars ease to a new state when the turn changes, never on first paint and
  // never in a loop; the reduced-motion rule in app.css stills them.
  const bar = $derived(
    `${size === "small" ? "w-[3px]" : "w-1"} transition-[height,background-color] duration-500 ease-in-out`,
  );
</script>

{#if label}
  <span
    class="inline-flex shrink-0 items-end {box}"
    role="img"
    aria-label={label}
  >
    <span class="{bar} rounded-full {theirs}"></span>
    <span class="{bar} rounded-full {mine}"></span>
  </span>
{:else}
  <span class="inline-flex shrink-0 items-end {box}" aria-hidden="true">
    <span class="{bar} rounded-full {theirs}"></span>
    <span class="{bar} rounded-full {mine}"></span>
  </span>
{/if}
