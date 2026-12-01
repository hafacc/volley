<script lang="ts">
  import { rise, soften } from "../motion";

  // An error floating over the screen rather than in its flow, so nothing
  // under it moves when it appears or goes. The live region stays mounted so
  // each new message is announced. It dismisses itself unless `lasting`.
  let {
    message,
    lasting = false,
    ondismiss,
    class: className = "",
  }: {
    message: string;
    lasting?: boolean;
    ondismiss: () => void;
    class?: string;
  } = $props();

  $effect(() => {
    if (message === "" || lasting) return;
    const timeout = setTimeout(ondismiss, 6000);
    return () => clearTimeout(timeout);
  });
</script>

<div
  class="pointer-events-none z-20 {className}"
  role="alert"
  aria-live="assertive"
>
  {#if message}
    <div
      class="pointer-events-auto flex items-start gap-3 rounded-2xl bg-ink py-3 pr-2 pl-4 text-sm font-medium text-bg shadow-[0_12px_32px_-12px_rgba(42,23,48,0.5)]"
      data-testid="toast"
      in:rise
      out:soften={{ duration: 120 }}
    >
      <p class="flex-1 pt-0.5">{message}</p>
      <button
        type="button"
        class="-my-1 rounded-full px-2 py-1 text-bg/70 hover:text-bg"
        aria-label="Dismiss"
        onclick={ondismiss}
      >
        ✕
      </button>
    </div>
  {/if}
</div>
