<script lang="ts">
  import { BASE_PATH } from "#lib/base.ts";
  import Button from "#lib/components/button.svelte";
  import DeadEnd from "#lib/components/dead-end.svelte";
  import Field from "#lib/components/field.svelte";
  import NotConfigured from "#lib/components/not-configured.svelte";
  import Sheet from "#lib/components/sheet.svelte";
  import SignIn from "#lib/components/sign-in.svelte";
  import { configured, db } from "#lib/firebase.ts";
  import { chatPath, idFromHash } from "#lib/links.ts";
  import { type ChatState, watchChat } from "#lib/live.ts";
  import { soften, unfold } from "#lib/motion.ts";
  import { session } from "#lib/session.svelte.ts";
  import { optionLabel, SETTING_GROUPS } from "#lib/settings.ts";
  import { joinChat } from "#lib/writes.ts";
  import { goto } from "$app/navigation";

  // The share link. The chat id rides in the fragment, which browsers never
  // send to a server, so the static host's logs never see it.
  let chatId = $state<string | null | undefined>(undefined);
  let link = $state.raw<ChatState>({ kind: "loading" });
  let title = $state("");
  let busy = $state(false);
  let failure = $state("");

  $effect(() => {
    const read = () => {
      chatId = idFromHash(window.location.hash);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  });

  $effect(() => {
    if (!chatId || !session.user) return;
    link = { kind: "loading" };
    return watchChat(chatId, (latest) => {
      link = latest;
    });
  });

  // A member opening the link (the creator, or the joiner again) just goes to
  // the chat.
  $effect(() => {
    const uid = session.user?.uid;
    if (link.kind === "ready" && uid && link.chat.members.includes(uid)) {
      goto(chatPath(link.chat.id), { replace: true });
    }
  });

  async function join(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const uid = session.user?.uid;
    if (!uid || link.kind !== "ready") return;
    busy = true;
    failure = "";
    try {
      await joinChat(db(), uid, link.chat, title.trim());
    } catch (error) {
      console.warn("join", error);
      failure =
        "You couldn't join. Someone else may have opened the invite first.";
      busy = false;
    }
  }
</script>

{#if !configured()}
  <NotConfigured />
{/if}
{#if chatId === null}
  <DeadEnd heading="This link is incomplete.">
    <p>Part of it may have been cut off. Ask for it again.</p>
  </DeadEnd>
{:else if link.kind === "missing"}
  <DeadEnd heading="This invite no longer works.">
    <p>It was cancelled, or the chat it opened has ended.</p>
    <a class="font-semibold text-rose" href="{BASE_PATH}/">Go to your chats</a>
  </DeadEnd>
{:else if link.kind === "taken"}
  <DeadEnd heading="This invite is taken.">
    <p>Someone else already opened it. An invite works for one person.</p>
    <a class="font-semibold text-rose" href="{BASE_PATH}/">Go to your chats</a>
  </DeadEnd>
{:else if link.kind === "error"}
  <DeadEnd heading="This invite didn't open.">
    <p>Check your connection and reload the page.</p>
  </DeadEnd>
{:else}
  <section class="flex flex-col gap-4 pt-2">
    <h1 class="font-display text-[2.25rem] leading-[1.05]">
      Someone wants to start a volley with you.
    </h1>
    <p class="text-muted">
      You each send one message, then wait for the other's reply.
    </p>
  </section>
  {#if !configured()}
    <!-- Nothing to load without a backend. -->
  {:else if !session.ready || chatId === undefined}
    <p class="loading text-muted">Loading…</p>
  {:else if !session.user}
    <Sheet>
      <p class="mb-4 font-semibold">Sign in with your phone to open it.</p>
      <SignIn />
    </Sheet>
  {:else if link.kind === "loading"}
    <p class="loading text-muted">Loading…</p>
  {:else if link.chat.status === "OPEN"}
    <div in:soften|global>
      <Sheet>
        <form class="flex flex-col gap-6" onsubmit={join}>
          <dl
            class="flex flex-col divide-y divide-line"
            aria-label="This chat's settings"
          >
            {#each SETTING_GROUPS as group (group.key)}
              <div
                class="flex items-baseline justify-between gap-4 py-2.5 first:pt-0"
              >
                <dt class="text-muted">{group.name}</dt>
                <dd class="font-semibold">
                  {optionLabel(group.key, link.chat[group.key])}
                </dd>
              </div>
            {/each}
          </dl>
          <Field
            label="Your name for this chat"
            placeholder="Alex from work"
            maxlength={80}
            bind:value={title}
            required
          />
          <Button type="submit" wide disabled={busy || title.trim() === ""}>
            Join chat
          </Button>
          {#if failure}
            <p
              class="text-sm font-medium text-danger"
              role="alert"
              transition:unfold
            >
              {failure}
            </p>
          {/if}
        </form>
      </Sheet>
    </div>
  {:else}
    <p class="text-muted">Opening…</p>
  {/if}
{/if}
