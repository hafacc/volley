<script lang="ts">
  import "../app.css";
  import { signOut } from "#lib/auth.ts";
  import { BASE_PATH } from "#lib/base.ts";
  import EmulatorBadge from "#lib/components/emulator-badge.svelte";
  import { session, startSession } from "#lib/session.svelte.ts";
  import { hideSplash } from "#lib/splash.ts";
  import { page } from "$app/state";

  let { children } = $props();

  $effect(() => startSession());
  // The splash from app.html covers the page until its first real screen is
  // ready: once auth has answered, or, for the chat list and a chat, once
  // their own data has arrived (those pages hide it themselves). It never
  // outstays a slow network by more than a few seconds.
  const waitsForData = $derived(
    page.route.id === "/" || page.route.id === "/chat",
  );
  $effect(() => {
    if (session.ready && !waitsForData) {
      requestAnimationFrame(() => hideSplash());
    }
  });
  $effect(() => {
    const fallback = setTimeout(hideSplash, 6000);
    return () => clearTimeout(fallback);
  });
</script>

<svelte:head>
  <title>volley</title>
  <meta name="description" content="A turn-based chat app for two people.">
  <link rel="icon" href="{BASE_PATH}/icon.svg">
  <link rel="manifest" href="{BASE_PATH}/manifest.webmanifest">
  <!-- Safari reads none of the manifest for Add to Home Screen; it wants these. -->
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="volley">
  <meta name="apple-mobile-web-app-status-bar-style" content="default">
  <link rel="apple-touch-icon" href="{BASE_PATH}/apple-touch-icon.png">
</svelte:head>

<EmulatorBadge />
<div class="mx-auto flex min-h-dvh max-w-md flex-col px-4 pb-10">
  <header class="flex h-16 shrink-0 items-center justify-between">
    <a href="{BASE_PATH}/" class="font-display text-[1.625rem] leading-none">
      volley
    </a>
    {#if session.user}
      <button
        type="button"
        class="rounded-full px-3 py-1.5 text-sm font-medium text-muted hover:bg-sunk hover:text-ink"
        onclick={() => signOut()}
      >
        Sign out
      </button>
    {/if}
  </header>
  <main class="flex flex-1 flex-col gap-5">{@render children()}</main>
</div>
