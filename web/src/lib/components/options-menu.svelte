<script lang="ts">
  import { tick } from "svelte";
  import { scale } from "svelte/transition";
  import { calm } from "../motion";

  /** One choice in the menu. */
  export interface MenuItem {
    /** What the item says. */
    label: string;
    /** What choosing it does; the menu closes first. */
    onselect: () => void;
    /** Whether it destroys something, shown in the danger color. */
    danger?: boolean;
  }

  // A "⋯" button that opens its items floating below it, so nothing on the
  // page moves. Closes on Escape, a tap outside, or a choice; arrow keys move
  // between items, as a menu's do.
  let { label, items }: { label: string; items: MenuItem[] } = $props();

  let open = $state(false);
  let root: HTMLDivElement | undefined = $state();
  let trigger: HTMLButtonElement | undefined = $state();
  let list: HTMLDivElement | undefined = $state();

  function entries(): HTMLButtonElement[] {
    return Array.from(
      list?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [],
    );
  }

  async function show(): Promise<void> {
    open = true;
    await tick();
    entries()[0]?.focus();
  }

  function hide(refocus: boolean): void {
    open = false;
    if (refocus) trigger?.focus();
  }

  function choose(item: MenuItem): void {
    hide(false);
    item.onselect();
  }

  function onkeydown(event: KeyboardEvent): void {
    const all = entries();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      hide(true);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      all[(at + 1) % all.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      all[(at - 1 + all.length) % all.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      all[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      all.at(-1)?.focus();
    } else if (event.key === "Tab") {
      hide(false);
    }
  }

  $effect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (root && !root.contains(event.target as Node)) hide(false);
    };
    window.addEventListener("pointerdown", outside);
    return () => window.removeEventListener("pointerdown", outside);
  });
</script>

<div class="relative shrink-0" bind:this={root}>
  <button
    type="button"
    class="flex size-10 items-center justify-center rounded-full text-muted hover:bg-sunk hover:text-ink aria-expanded:bg-sunk aria-expanded:text-ink"
    aria-label={label}
    aria-haspopup="menu"
    aria-expanded={open}
    bind:this={trigger}
    onclick={() => (open ? hide(false) : show())}
  >
    <svg
      viewBox="0 0 24 24"
      class="size-5"
      fill="currentColor"
      aria-hidden="true"
    >
      <circle cx="5" cy="12" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="19" cy="12" r="1.75" />
    </svg>
  </button>
  {#if open}
    <div
      class="absolute top-full right-0 z-30 mt-1 flex min-w-48 origin-top-right flex-col rounded-2xl bg-surface py-1.5 shadow-[0_1px_0_var(--color-line),0_16px_40px_-12px_rgba(42,23,48,0.35)]"
      role="menu"
      aria-label={label}
      tabindex="-1"
      bind:this={list}
      {onkeydown}
      transition:scale={{ start: 0.96, opacity: 0, duration: calm(120) }}
    >
      {#each items as item (item.label)}
        <button
          type="button"
          role="menuitem"
          class="px-4 py-2.5 text-left font-medium hover:bg-sunk focus-visible:bg-sunk focus-visible:outline-none {item.danger
            ? "text-danger"
            : "text-ink"}"
          onclick={() => choose(item)}
        >
          {item.label}
        </button>
      {/each}
    </div>
  {/if}
</div>
