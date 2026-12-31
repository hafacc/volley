<script lang="ts">
  import { getDocFromServer } from "firebase/firestore";
  import { untrack } from "svelte";
  import { BASE_PATH } from "#lib/base.ts";
  import Button from "#lib/components/button.svelte";
  import DeadEnd from "#lib/components/dead-end.svelte";
  import Field from "#lib/components/field.svelte";
  import NotConfigured from "#lib/components/not-configured.svelte";
  import Sheet from "#lib/components/sheet.svelte";
  import SignIn from "#lib/components/sign-in.svelte";
  import { configured, db, errorCode } from "#lib/firebase.ts";
  import { chatPath, idFromHash } from "#lib/links.ts";
  import { type ChatState, watchChat } from "#lib/live.ts";
  import { soften, unfold } from "#lib/motion.ts";
  import { session } from "#lib/session.svelte.ts";
  import { optionLabel, SETTING_GROUPS, sameSettings } from "#lib/settings.ts";
  import type { Chat, Message } from "#lib/types.ts";
  import { chatFrom, chatRef, inviteMessage, joinChat } from "#lib/writes.ts";
  import { goto } from "$app/navigation";

  // The share link. The chat id rides in the fragment, which browsers never
  // send to a server, so the static host's logs never see it.
  let chatId = $state<string | null | undefined>(undefined);
  let link = $state.raw<ChatState>({ kind: "loading" });
  let title = $state("");
  // Whether the person has typed a title, after which the inviter's name no
  // longer fills it in.
  let titleTouched = $state(false);
  let busy = $state(false);
  let failure = $state("");
  // The inviter's first message, keyed by its id so a stale answer is never
  // shown for another: loading until the server answers, then shown, or gone
  // when the server says it is missing or expired.
  let opener = $state.raw<
    | { id: string; state: "loading" }
    | { id: string; state: "shown"; message: Message }
    | { id: string; state: "gone" }
    | null
  >(null);
  let now = $state(Date.now());
  const OPENER_RETRY_MILLIS = [1_000, 5_000, 30_000];

  const chat = $derived(link.kind === "ready" ? link.chat : null);
  const inviter = $derived(chat?.inviterName?.trim() ?? "");

  $effect(() => {
    const read = () => {
      chatId = idFromHash(window.location.hash);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  });

  // An open invite reads without signing in; once auth has answered, so a
  // member isn't first refused as a stranger.
  $effect(() => {
    void session.user?.uid;
    if (!chatId || !session.ready || !configured()) return;
    link = { kind: "loading" };
    return watchChat(chatId, (latest) => {
      link = latest;
    });
  });

  $effect(() => {
    if (!titleTouched && inviter !== "") title = inviter;
  });

  const openerSource = $derived(
    chat?.status === "OPEN" && chat.lastMessageId !== null
      ? { id: chat.id, lastMessageId: chat.lastMessageId }
      : null,
  );
  const openerKey = $derived(
    openerSource ? `${openerSource.id}/${openerSource.lastMessageId}` : null,
  );

  // Fetched once per message. The rules refuse a missing or expired one,
  // which is the server saying it's gone; anything else is retried.
  $effect(() => {
    if (openerKey === null) return;
    const source = untrack(() => openerSource);
    if (source === null) return;
    const id = source.lastMessageId;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    opener = { id, state: "loading" };
    const attempt = (failures: number): void => {
      inviteMessage(db(), source)
        .then((message) => {
          if (stopped) return;
          opener =
            message === null
              ? { id, state: "gone" }
              : { id, state: "shown", message };
        })
        .catch((error) => {
          if (stopped) {
            return;
          } else if (errorCode(error) === "permission-denied") {
            opener = { id, state: "gone" };
          } else {
            console.warn("invite message", error);
            const delay =
              OPENER_RETRY_MILLIS[
                Math.min(failures, OPENER_RETRY_MILLIS.length - 1)
              ];
            retry = setTimeout(() => attempt(failures + 1), delay);
          }
        });
    };
    attempt(0);
    return () => {
      stopped = true;
      clearTimeout(retry);
    };
  });

  // Ticks while the message shows, so it goes at its expiry as in the chat.
  $effect(() => {
    if (opener?.state !== "shown") return;
    const timer = setInterval(() => {
      now = Date.now();
    }, 1000);
    return () => clearInterval(timer);
  });

  // A member opening the link (the creator, or the joiner again) just goes to
  // the chat. Not while joining: the cache shows the join before the server
  // has accepted it, and it may refuse.
  $effect(() => {
    const uid = session.user?.uid;
    if (
      !busy &&
      link.kind === "ready" &&
      uid &&
      link.chat.members.includes(uid)
    ) {
      goto(chatPath(link.chat.id), { replace: true });
    }
  });

  async function join(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const uid = session.user?.uid;
    if (!uid || chat === null) return;
    const shown = chat;
    busy = true;
    failure = "";
    try {
      await joinChat(db(), uid, shown, title.trim());
      await goto(chatPath(shown.id), { replace: true });
    } catch (error) {
      console.warn("join", error);
      failure = (await settingsChanged(shown))
        ? "The settings just changed. Check them and join again."
        : "You couldn't join. Someone else may have opened the invite first.";
      busy = false;
    }
  }

  // A change the inviter asked for after writing first, which the joiner
  // answers once in.
  function requestLine(current: Chat): string {
    const proposal = current.proposal;
    const changes = SETTING_GROUPS.filter(
      (group) =>
        proposal !== null && proposal[group.key] !== current[group.key],
    ).map(
      (group) =>
        `${group.name.toLowerCase()} to ${optionLabel(group.key, proposal?.[group.key] ?? 0)}`,
    );
    const who = inviter === "" ? "They also want" : `${inviter} also wants`;
    return `${who} to change ${changes.join(" and ")}. You can answer once you've joined.`;
  }

  // Whether the server's settings differ from those shown, which is why the
  // rules refuse a join written with the old ones.
  async function settingsChanged(
    shown: NonNullable<typeof chat>,
  ): Promise<boolean> {
    try {
      const latest = chatFrom(await getDocFromServer(chatRef(db(), shown.id)));
      return (
        latest !== null &&
        latest.status === "OPEN" &&
        !sameSettings(latest, shown)
      );
    } catch {
      return false;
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
    {#if session.user}
      <a class="font-semibold text-rose" href="{BASE_PATH}/">
        Go to your chats
      </a>
    {/if}
  </DeadEnd>
  {#if session.ready && !session.user}
    <Sheet>
      <p class="mb-4 font-semibold">
        If you joined it, sign in to open the chat.
      </p>
      <SignIn />
    </Sheet>
  {/if}
{:else if link.kind === "error"}
  <DeadEnd heading="This invite didn't open.">
    <p>Check your connection and reload the page.</p>
  </DeadEnd>
{:else}
  <section class="flex flex-col gap-4 pt-2">
    <h1 class="font-display text-[2.25rem] leading-[1.05]">
      {inviter === ""
        ? "You've been invited to a volley."
        : `${inviter} invited you to a volley.`}
    </h1>
    <p class="text-muted">
      You each send one message, then wait for the other's reply.
    </p>
  </section>
  {#if !configured()}
    <!-- Nothing to load without a backend. -->
  {:else if !session.ready || chatId === undefined || link.kind === "loading"}
    <p class="loading text-muted">Loading…</p>
  {:else if chat !== null && chat.status === "OPEN"}
    {const current = $derived(
      opener?.id === chat.lastMessageId ? opener : null,
    )}
    {const message = $derived(
      current?.state === "shown" && current.message.expiresAt.toMillis() > now
        ? current.message
        : null,
    )}
    <div class="flex flex-col gap-4" in:soften|global>
      {#if chat.lastSeq > 0}
        <section
          class="flex flex-col items-start gap-1"
          aria-label="Their message"
        >
          <p class="px-1 text-sm text-muted">
            {inviter === "" ? "They wrote first" : `${inviter} wrote first`}
          </p>
          {#if message}
            <p
              class="max-w-[82%] whitespace-pre-wrap break-words rounded-[1.375rem] rounded-bl-md bg-theirs px-4 py-2.5 text-[1.0625rem] leading-snug text-on-theirs shadow-[0_1px_0_var(--color-line)]"
              data-testid="invite-message"
            >
              {message.text}
            </p>
            <p class="px-1 text-xs text-muted">
              Join to reply. It's your turn once you're in.
            </p>
          {:else if current === null || current.state === "loading"}
            <p class="loading px-1 text-sm text-muted">Loading…</p>
          {:else}
            <p
              class="px-1 text-sm text-muted"
              data-testid="invite-message-gone"
            >
              Their message has already disappeared.
            </p>
          {/if}
        </section>
      {/if}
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
                  {optionLabel(group.key, chat[group.key])}
                </dd>
              </div>
            {/each}
          </dl>
          {#if chat.proposal}
            <p class="text-sm text-muted" data-testid="invite-request">
              {requestLine(chat)}
            </p>
          {/if}
          {#if session.user}
            <Field
              label="Save this chat as"
              placeholder="Alex from work"
              note="Only you see this. Most people use the other person's name."
              maxlength={80}
              bind:value={title}
              oninput={() => (titleTouched = true)}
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
          {/if}
        </form>
      </Sheet>
      {#if !session.user}
        <Sheet>
          <p class="mb-4 font-semibold">
            Sign in with your phone to join. Nobody can look you up by your
            number.
          </p>
          <SignIn />
        </Sheet>
      {/if}
    </div>
  {:else}
    <p class="text-muted">Opening…</p>
  {/if}
{/if}
