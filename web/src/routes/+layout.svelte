<script lang="ts">
  import "../app.css";
  import { signOut } from "#lib/auth.ts";
  import { BASE_PATH } from "#lib/base.ts";
  import EmulatorBadge from "#lib/components/emulator-badge.svelte";
  import { session, startSession } from "#lib/session.svelte.ts";
  import {
    OG_IMAGE,
    PRIVATE_ROUTES,
    SITE_DESCRIPTION,
    SITE_JSON_LD,
    SITE_NAME,
    SITE_TITLE,
    SITE_URL,
  } from "#lib/site.ts";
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

  const indexed = $derived(!PRIVATE_ROUTES.has(page.route.id ?? ""));
  // An invite link's preview shows its own address; the fragment never
  // reaches a server, so the path is the whole of it.
  const pageUrl = $derived(`${SITE_URL}${page.url.pathname}`);
  // The closing tag is split so it can't end this script block.
  const jsonLd = `<script type="application/ld+json">${JSON.stringify(SITE_JSON_LD)}</${"script"}>`;
</script>

<svelte:head>
  <title>{SITE_TITLE}</title>
  <meta name="description" content={SITE_DESCRIPTION}>
  {#if indexed}
    <link rel="canonical" href={pageUrl}>
  {:else}
    <meta name="robots" content="noindex">
  {/if}
  <meta property="og:type" content="website">
  <meta property="og:url" content={pageUrl}>
  <meta property="og:site_name" content={SITE_NAME}>
  <meta property="og:title" content={SITE_TITLE}>
  <meta property="og:description" content={SITE_DESCRIPTION}>
  <meta property="og:image" content={OG_IMAGE.url}>
  <meta property="og:image:width" content={String(OG_IMAGE.width)}>
  <meta property="og:image:height" content={String(OG_IMAGE.height)}>
  <meta property="og:image:alt" content={OG_IMAGE.alt}>
  <meta property="og:locale" content="en_US">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content={SITE_TITLE}>
  <meta name="twitter:description" content={SITE_DESCRIPTION}>
  <meta name="twitter:image" content={OG_IMAGE.url}>
  {#if indexed}
    {@html jsonLd}
  {/if}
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
