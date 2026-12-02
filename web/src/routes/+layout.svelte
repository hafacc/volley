<script lang="ts">
  import "../app.css";
  import { prefersReducedMotion } from "svelte/motion";
  import { signOut } from "#lib/auth.ts";
  import { BASE_PATH } from "#lib/base.ts";
  import EmulatorBadge from "#lib/components/emulator-badge.svelte";
  import { configured } from "#lib/firebase.ts";
  import { startInstall } from "#lib/install.svelte.ts";
  import { reconnectOnResume } from "#lib/resume.svelte.ts";
  import { session, startSession } from "#lib/session.svelte.ts";
  import { shell } from "#lib/shell.svelte.ts";
  import {
    INVITE_DESCRIPTION,
    INVITE_TITLE,
    OG_IMAGE,
    PRIVATE_ROUTES,
    SITE_DESCRIPTION,
    SITE_JSON_LD,
    SITE_NAME,
    SITE_TITLE,
    SITE_URL,
  } from "#lib/site.ts";
  import { hideSplash } from "#lib/splash.ts";
  import {
    STARTUP_SCHEMES,
    STARTUP_SCREENS,
    startupImageMedia,
    startupImagePath,
  } from "#lib/startup-images.ts";
  import { trackViewport } from "#lib/viewport.ts";
  import { onNavigate } from "$app/navigation";
  import { page } from "$app/state";

  let { children } = $props();

  $effect(() => startSession());
  $effect(() => startInstall());
  $effect(() =>
    configured() && session.user ? reconnectOnResume() : undefined,
  );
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
  // An invite link's preview speaks to the person invited.
  const invite = $derived(page.route.id === "/join");
  const title = $derived(invite ? INVITE_TITLE : SITE_TITLE);
  const description = $derived(invite ? INVITE_DESCRIPTION : SITE_DESCRIPTION);
  // An invite link's preview shows its own address; the fragment never
  // reaches a server, so the path is the whole of it.
  const pageUrl = $derived(`${SITE_URL}${page.url.pathname}`);
  // The closing tag is split so it can't end this script block.
  const jsonLd = `<script type="application/ld+json">${JSON.stringify(SITE_JSON_LD)}</${"script"}>`;

  // The chat screen is a fixed column sized to what's visible above the
  // keyboard, with only its messages scrolling.
  const fitted = $derived(page.route.id === "/chat");
  $effect(() => {
    if (!fitted) return;
    const root = document.documentElement;
    root.classList.add("app-shell");
    const stop = trackViewport();
    return () => {
      stop();
      root.classList.remove("app-shell");
    };
  });

  // Pages cross-fade where the browser can, except under the splash.
  onNavigate((navigation) => {
    if (
      !document.startViewTransition ||
      prefersReducedMotion.current ||
      document.getElementById("splash")
    ) {
      return;
    }
    return new Promise((resolve) => {
      document.startViewTransition(async () => {
        resolve();
        await navigation.complete;
      });
    });
  });
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description}>
  {#if indexed}
    <link rel="canonical" href={pageUrl}>
  {:else}
    <meta name="robots" content="noindex">
  {/if}
  <meta property="og:type" content="website">
  <meta property="og:url" content={pageUrl}>
  <meta property="og:site_name" content={SITE_NAME}>
  <meta property="og:title" content={title}>
  <meta property="og:description" content={description}>
  <meta property="og:image" content={OG_IMAGE.url}>
  <meta property="og:image:width" content={String(OG_IMAGE.width)}>
  <meta property="og:image:height" content={String(OG_IMAGE.height)}>
  <meta property="og:image:alt" content={OG_IMAGE.alt}>
  <meta property="og:locale" content="en_US">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content={title}>
  <meta name="twitter:description" content={description}>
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
  <!-- Otherwise iOS shows white until the first paint. -->
  {#each STARTUP_SCREENS as screen (screen)}
    {#each STARTUP_SCHEMES as scheme (scheme)}
      <link
        rel="apple-touch-startup-image"
        media={startupImageMedia(screen, scheme)}
        href="{BASE_PATH}/{startupImagePath(screen, scheme)}"
      >
    {/each}
  {/each}
</svelte:head>

<EmulatorBadge />
<div
  class="mx-auto flex max-w-md flex-col px-4 {fitted
    ? "fixed inset-x-0 top-[var(--app-top,0px)] h-[var(--app-height,100dvh)]"
    : "min-h-dvh pb-10"}"
>
  {#if !(fitted && shell.conversation)}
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
  {/if}
  <main
    class="flex min-h-0 flex-1 flex-col gap-5 {fitted && !shell.conversation
      ? "-mx-4 overflow-y-auto px-4 pb-10"
      : ""}"
  >
    {@render children()}
  </main>
</div>
