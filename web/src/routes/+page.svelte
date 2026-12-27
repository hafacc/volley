<script lang="ts">
  import { deleteDoc } from "firebase/firestore";
  import { flip } from "svelte/animate";
  import { BASE_PATH } from "#lib/base.ts";
  import Button from "#lib/components/button.svelte";
  import NotConfigured from "#lib/components/not-configured.svelte";
  import NotifyControl from "#lib/components/notify-control.svelte";
  import Sheet from "#lib/components/sheet.svelte";
  import SignIn from "#lib/components/sign-in.svelte";
  import TurnMark from "#lib/components/turn-mark.svelte";
  import { configured, db } from "#lib/firebase.ts";
  import { install, promptInstall } from "#lib/install.svelte.ts";
  import { chatPath } from "#lib/links.ts";
  import { chatOver, watchMyChats, watchMyTitles } from "#lib/live.ts";
  import { calm, soften } from "#lib/motion.ts";
  import { session } from "#lib/session.svelte.ts";
  import { hideSplash } from "#lib/splash.ts";
  import { compareChats, statusLine, turnSide } from "#lib/status.ts";
  import type { Chat, ChatTitle } from "#lib/types.ts";
  import { titleRef } from "#lib/writes.ts";
  import { browser } from "$app/env";
  import { goto } from "$app/navigation";

  let titles = $state.raw<ChatTitle[] | null>(null);

  let chats = $state.raw<Map<string, Chat>>(new Map());
  let nowMillis = $state(Date.now());
  const checked = new Set<string>();

  $effect(() => {
    const uid = session.user?.uid;
    // A different account, or none, starts from nothing: no titles or chats
    // of whoever was signed in before.
    titles = null;
    chats = new Map();
    checked.clear();
    if (!uid) return;
    const stopTitles = watchMyTitles(uid, (latest, fromServer) => {
      titles = latest;
      if (fromServer) sweep(uid, latest);
    });
    const stopChats = watchMyChats(uid, (latest) => {
      const next = new Map(latest.map((chat) => [chat.id, chat]));
      // A chat that drops out of the query has ended (its tombstone has no
      // members), so its title is checked again.
      let dropped = false;
      for (const id of chats.keys()) {
        if (!next.has(id)) {
          checked.delete(id);
          dropped = true;
        }
      }
      chats = next;
      if (dropped && titles !== null) sweep(uid, titles);
    });
    return () => {
      stopTitles();
      stopChats();
    };
  });

  $effect(() => {
    const tick = (): void => {
      nowMillis = Date.now();
    };
    // Timers stall while the page is hidden, so coming back catches up at once.
    const onVisibility = (): void => {
      if (document.visibilityState === "visible") tick();
    };
    const ticker = setInterval(tick, 15_000);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(ticker);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  });

  $effect(() => {
    if (session.ready && (!session.user || titles !== null)) {
      requestAnimationFrame(() => hideSplash());
    }
  });

  // A title whose chat ended or is gone names nothing, so it goes. The
  // `cleanUpEnded` function deletes it too; this covers the moment before.
  function sweep(uid: string, latest: ChatTitle[]): void {
    for (const entry of latest) {
      if (checked.has(entry.id)) continue;
      checked.add(entry.id);
      chatOver(entry.id)
        .then((over) => {
          if (over) return deleteDoc(titleRef(db(), uid, entry.id));
        })
        .catch((error) => {
          // Offline: ask again on a later snapshot.
          checked.delete(entry.id);
          console.warn("sweep title", error);
        });
    }
  }

  const rows = $derived(
    (titles ?? [])
      .map((entry) => ({ entry, chat: chats.get(entry.id) }))
      .sort((left, right) => compareRows(left, right, nowMillis)),
  );

  // A title whose chat hasn't loaded yet sorts last until it does.
  function compareRows(
    left: { entry: ChatTitle; chat: Chat | undefined },
    right: { entry: ChatTitle; chat: Chat | undefined },
    now: number,
  ): number {
    const uid = session.user?.uid ?? "";
    if (left.chat && right.chat) {
      return compareChats(left.chat, right.chat, uid, now);
    } else if (left.chat || right.chat) {
      return left.chat ? -1 : 1;
    } else {
      return (
        (right.entry.createdAt?.toMillis() ?? 0) -
        (left.entry.createdAt?.toMillis() ?? 0)
      );
    }
  }
</script>

{#if !configured()}
  <NotConfigured />
{/if}

<!-- The static build holds the signed-out screen, so it reads without
     JavaScript; with it, the splash covers the page until auth answers. -->
{#if browser && !session.ready}
  <p class="loading text-muted">Loading…</p>
{:else if !session.user}
  <section class="flex flex-col gap-6 pt-4">
    <h1 class="font-display text-[2.5rem] leading-[1.05] tracking-[-0.01em]">
      Take turns. One message each.
    </h1>
    <div class="flex flex-col gap-2" aria-hidden="true">
      <p
        class="max-w-[80%] self-start rounded-[1.375rem] rounded-bl-md bg-theirs px-4 py-2.5 text-on-theirs shadow-[0_1px_0_var(--color-line)]"
      >
        Who are you?
      </p>
      <p
        class="max-w-[80%] self-end rounded-[1.375rem] rounded-br-md bg-mine px-4 py-2.5 text-on-mine"
      >
        I—I hardly know, sir, just at present.
      </p>
      <p
        class="max-w-[80%] self-start rounded-[1.375rem] rounded-bl-md bg-theirs px-4 py-2.5 text-on-theirs shadow-[0_1px_0_var(--color-line)]"
      >
        What do you mean by that? Explain yourself!
      </p>
      <div class="flex items-center justify-between gap-3">
        <p class="text-xs text-muted italic">
          Alice's Adventures in Wonderland, 1865
        </p>
        <p class="flex items-center gap-2 text-sm font-semibold text-rose">
          Your turn <TurnMark turn="mine" size="small" />
        </p>
      </div>
    </div>
    <p class="text-[1.0625rem] text-muted">
      Send a message, then wait for their reply. Invite one person to chat and
      it's only ever the two of you. Nobody can look you up.
    </p>
  </section>
  <Sheet><SignIn /></Sheet>
{:else}
  <div class="flex items-center justify-between gap-3 pt-2">
    <h1 class="font-display text-[2rem] leading-none">Chats</h1>
    <Button class="h-10 px-5" onclick={() => goto(`${BASE_PATH}/new/`)}>
      Invite
    </Button>
  </div>
  <NotifyControl uid={session.user.uid} place="banner" />
  {#if titles === null}
    <p class="loading text-muted">Loading…</p>
  {:else if rows.length === 0}
    <div class="flex flex-col gap-4 pt-8" in:soften|global>
      <TurnMark turn="none" label="No chats" />
      <h2 class="font-display text-[1.5rem] leading-tight">No chats yet.</h2>
      <p class="text-muted">
        Invite someone to chat. Either of you can go first.
      </p>
      <div>
        <Button onclick={() => goto(`${BASE_PATH}/new/`)}
          >Invite someone</Button
        >
      </div>
    </div>
  {:else}
    <ul class="-mx-4 flex flex-col" aria-label="Chats" in:soften|global>
      {#each rows as row (row.entry.id)}
        {const uid = $derived(session.user.uid)}
        <li
          class="border-b border-line last:border-b-0"
          animate:flip={{ duration: calm(220) }}
          in:soften
        >
          <a
            href={chatPath(row.entry.id)}
            class="flex items-center gap-4 px-4 py-4 hover:bg-sunk"
          >
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate font-display text-[1.25rem] leading-snug">
                {row.entry.title}
              </span>
              <span
                class="text-sm {row.chat && turnSide(row.chat, uid) === "mine"
                  ? "font-semibold text-rose"
                  : "text-muted"}"
              >
                {row.chat ? statusLine(row.chat, uid, nowMillis) : "…"}
              </span>
            </span>
            <!-- Before its chat loads the row holds a resting mark, so
                 nothing shifts when it arrives. -->
            <TurnMark turn={row.chat ? turnSide(row.chat, uid) : "none"} />
          </a>
        </li>
      {/each}
    </ul>
  {/if}
  <div class="mt-auto flex flex-col gap-3 pt-6">
    <NotifyControl uid={session.user.uid} place="footer" />
    {#if install.available}
      <p class="text-center text-sm">
        <button
          type="button"
          class="font-semibold text-muted underline-offset-2 hover:text-ink hover:underline"
          onclick={promptInstall}
        >
          Install volley
        </button>
      </p>
    {/if}
  </div>
{/if}
