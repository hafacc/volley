<script lang="ts">
  import { browser } from "$app/env";
  import { unfold } from "../motion";
  import {
    checkPush,
    dismissPushBanner,
    iosBrowser,
    isIos,
    push,
    turnOffPush,
    turnOnPush,
  } from "../push.svelte";

  // The chat list's notification controls: a dismissible banner offering to
  // turn them on (or, on an iPhone tab, explaining Add to Home Screen first),
  // and, at the foot of the list, the switch for this device.
  let { uid, place }: { uid: string; place: "banner" | "footer" } = $props();

  let showSteps = $state(false);
  // Read once: neither changes while the page is open.
  const ios = browser && isIos();
  const browserKind = ios ? iosBrowser() : "safari";

  $effect(() => {
    if (place === "banner") checkPush(uid);
  });
</script>

{#if place === "banner" &&
  !push.dismissed &&
  push.status !== "hidden" &&
  push.status !== "on"}
  <!-- A row in the list's own rhythm, sitting directly on top of it. -->
  <div
    class="-mx-4 -mb-5 border-b border-line"
    data-testid="notify-banner"
    transition:unfold
  >
    <div class="flex items-center gap-3 pl-4">
      <svg
        class="size-5 shrink-0 text-rose"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path
          d="M5 8a5 5 0 0 1 10 0c0 4 1.5 5.5 1.5 5.5h-13S5 12 5 8ZM8.5 16.5a1.6 1.6 0 0 0 3 0"
        />
      </svg>
      <p class="min-w-0 flex-1 py-3 text-[0.9375rem] leading-5">
        {#if push.status === "install"}
          Add volley to your Home Screen to get notifications
        {:else if push.status === "blocked"}
          {#if ios}
            Notifications are off for volley in Settings › Notifications
          {:else}
            Notifications are blocked in this browser's site settings
          {/if}
        {:else}
          Get notified when it's your turn
        {/if}
      </p>
      {#if push.status === "install"}
        <button
          type="button"
          class="h-11 shrink-0 px-1 text-[0.9375rem] font-semibold text-rose hover:text-rose-ink"
          aria-expanded={showSteps}
          onclick={() => (showSteps = !showSteps)}
        >
          How
        </button>
      {:else if push.status !== "blocked"}
        <button
          type="button"
          class="h-11 shrink-0 px-1 text-[0.9375rem] font-semibold text-rose hover:text-rose-ink disabled:opacity-40"
          aria-label="Turn on notifications"
          disabled={push.busy}
          onclick={() => turnOnPush(uid)}
        >
          Turn on
        </button>
      {/if}
      <button
        type="button"
        class="flex size-11 shrink-0 items-center justify-center text-muted hover:text-ink"
        aria-label="Dismiss"
        onclick={dismissPushBanner}
      >
        <svg
          class="size-4"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
        </svg>
      </button>
    </div>
    {#if push.status === "install" && showSteps}
      <p class="pr-4 pb-3 pl-12 text-sm text-muted" transition:unfold>
        {#if browserKind === "in-app"}
          This app's browser can't add to the Home Screen. Open volley in
          <span class="font-semibold text-ink">Safari</span>, tap
          <span class="font-semibold text-ink">Share</span> (in the menu beside
          the address), then
          <span class="font-semibold text-ink">Add to Home Screen</span> (under
          View More), and open volley from there.
        {:else if browserKind === "other"}
          In your browser's <span class="font-semibold text-ink">Share</span>
          menu, choose
          <span class="font-semibold text-ink">Add to Home Screen</span> (under
          View More), and open volley from there.
        {:else}
          In Safari, tap <span class="font-semibold text-ink">Share</span> (in
          the menu beside the address), then
          <span class="font-semibold text-ink">Add to Home Screen</span> (under
          View More), and open volley from there.
        {/if}
        You'll sign in again there.
      </p>
    {/if}
    {#if push.failure}
      <p
        class="pr-4 pb-3 pl-12 text-sm font-medium text-danger"
        role="alert"
        transition:unfold
      >
        {push.failure}
      </p>
    {/if}
  </div>
{:else if place === "footer"}
  {#if push.status === "on"}
    <p class="text-center text-sm text-muted">
      Notifications are on for this device.
      <button
        type="button"
        class="font-semibold text-ink underline-offset-2 hover:underline"
        onclick={() => turnOffPush(uid)}
      >
        Turn off
      </button>
    </p>
  {:else if push.status === "off" && push.dismissed}
    <p class="text-center text-sm">
      <button
        type="button"
        class="font-semibold text-muted underline-offset-2 hover:text-ink hover:underline"
        disabled={push.busy}
        onclick={() => turnOnPush(uid)}
      >
        Turn on notifications
      </button>
    </p>
    {#if push.failure}
      <p class="text-center text-sm font-medium text-danger" role="alert">
        {push.failure}
      </p>
    {/if}
  {/if}
{/if}
