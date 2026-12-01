<script lang="ts">
  import type { Snippet } from "svelte";

  // The one raised surface: forms and decisions sit on it, everything else
  // sits on the paper.
  let {
    tone = "plain",
    class: className = "",
    children,
  }: {
    tone?: "plain" | "rose";
    class?: string;
    children: Snippet;
  } = $props();
</script>

<section
  class="rounded-[1.75rem] p-5 {tone === "rose"
    ? "bg-rose-soft"
    : "bg-surface shadow-[0_1px_0_var(--color-line),0_12px_32px_-16px_rgba(42,23,48,0.25)]"} {className}"
>
  {@render children()}
</section>
