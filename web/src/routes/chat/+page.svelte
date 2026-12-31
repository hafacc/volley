<script lang="ts">
  import { deleteDoc, onSnapshot } from "firebase/firestore";
  import { tick } from "svelte";
  import { fitHeight } from "#lib/autosize.ts";
  import { BASE_PATH } from "#lib/base.ts";
  import Button from "#lib/components/button.svelte";
  import DeadEnd from "#lib/components/dead-end.svelte";
  import Field from "#lib/components/field.svelte";
  import NotConfigured from "#lib/components/not-configured.svelte";
  import OptionsMenu, {
    type MenuItem,
  } from "#lib/components/options-menu.svelte";
  import SettingsPicker from "#lib/components/settings-picker.svelte";
  import SettingsPills from "#lib/components/settings-pills.svelte";
  import Sheet from "#lib/components/sheet.svelte";
  import SignIn from "#lib/components/sign-in.svelte";
  import Toast from "#lib/components/toast.svelte";
  import TurnMark from "#lib/components/turn-mark.svelte";
  import { FOREVER } from "#lib/expiry.ts";
  import { configured, db } from "#lib/firebase.ts";
  import { rememberInviterName } from "#lib/inviter-name.ts";
  import { idFromHash, shareUrl } from "#lib/links.ts";
  import { type ChatState, watchChat, watchMessages } from "#lib/live.ts";
  import { rise, soften, unfold } from "#lib/motion.ts";
  import { resumes } from "#lib/resume.svelte.ts";
  import { session } from "#lib/session.svelte.ts";
  import {
    countdown,
    optionLabel,
    SETTING_GROUPS,
    sameSettings,
  } from "#lib/settings.ts";
  import { shell } from "#lib/shell.svelte.ts";
  import { inviteShare } from "#lib/site.ts";
  import { hideSplash } from "#lib/splash.ts";
  import { canSend, isMissed, missedMessages, turnSide } from "#lib/status.ts";
  import type { Chat, Message, Proposal, TimeSettings } from "#lib/types.ts";
  import {
    acceptProposal,
    cancelChat,
    clearProposal,
    deleteMessage,
    droppedBy,
    editInvite,
    endChat,
    INVITER_NAME_MAX,
    markOpened,
    needsSettling,
    proposeSettings,
    renameTitle,
    replaceProposal,
    sendMessage,
    settleExpiry,
    settleFromUnseen,
    titleRef,
  } from "#lib/writes.ts";
  import { browser } from "$app/env";
  import { goto } from "$app/navigation";

  let chatId = $state<string | null | undefined>(undefined);
  let link = $state.raw<ChatState>({ kind: "loading" });
  let title = $state("");
  let titleDraft = $state("");
  let renaming = $state(false);
  // Messages as last delivered by the server, tagged with the chat and the
  // `lastSeq` they were queried for, so nothing of another chat or an older
  // count is ever taken for the current one.
  let delivered = $state.raw<{
    chatId: string;
    lastSeq: number;
    messages: Message[];
  } | null>(null);
  let messagesFailed = $state(false);
  let now = $state(Date.now());
  let draft = $state("");
  let busy = $state(false);
  let failure = $state("");
  // The settings sheet, open on one setting when a pill was tapped.
  let editing = $state<{ focus: keyof TimeSettings | null } | null>(null);
  let inviterDraft = $state("");
  let proposed = $state<TimeSettings>({
    lookBackSeconds: 0,
    viewSeconds: 0,
    maxVolleys: 0,
  });
  let confirmingEnd = $state(false);
  let copied = $state(false);
  const canShare = browser && typeof navigator.share === "function";
  let field: HTMLTextAreaElement | undefined = $state();
  let scroller: HTMLDivElement | undefined = $state();
  let content: HTMLDivElement | undefined = $state();
  // Whether the list follows its newest end; scrolling up to read stops it.
  let pinned = true;
  let lastReaderInput = Number.NEGATIVE_INFINITY;
  const READER_INPUT_MILLIS = 1000;
  const NEAR_BOTTOM_PX = 64;
  // Messages arriving after the first load rise in; the first load doesn't.
  let arrivalsOn = $state(false);

  // Each side effect on a message is attempted once per state of it, so a
  // refusal (a clock slightly off, a race with the other member) is not
  // retried every second.
  const attempted = new Set<string>();
  const OPEN_ATTEMPTS = 3;
  // Opens still being written or retried. A reply waits for them: it may
  // drop the message it answers, after which the open is refused and the
  // message reads as missed though it was read.
  const opening = new Set<Promise<void>>();

  const chat: Chat | null = $derived(link.kind === "ready" ? link.chat : null);
  const uid = $derived(session.user?.uid ?? null);
  const messages: Message[] = $derived(
    delivered !== null && delivered.chatId === chatId ? delivered.messages : [],
  );
  // Whether `messages` is the server's answer for the chat's current count:
  // until then the empty state would be a guess, and a send would compute
  // the messages it drops from a stale list.
  const messagesLoaded = $derived(
    delivered !== null &&
      delivered.chatId === chatId &&
      delivered.lastSeq === (chat?.lastSeq ?? -1),
  );
  const visible = $derived(
    messages.filter(
      (message) =>
        message.expiresAt.toMillis() > now &&
        message.dropsAtSeq > (chat?.lastSeq ?? 0),
    ),
  );
  // Messages and the places where one expired unopened, in the order sent.
  const timeline = $derived.by(() => {
    const shown = new Set(visible.map((message) => message.id));
    const missed = chat === null ? [] : missedMessages(chat, now);
    return [
      ...visible.map((message) => ({
        kind: "message" as const,
        id: message.id,
        seq: message.seq,
        message,
      })),
      ...missed
        .filter((entry) => !shown.has(entry.id))
        .map((entry) => ({
          kind: "missed" as const,
          id: entry.id,
          seq: entry.seq,
          senderUid: entry.senderUid,
        })),
    ].sort((first, second) => first.seq - second.seq);
  });

  // Another chat in the same page (a notification tap, back and forward)
  // starts from nothing, so no state of the previous one carries over.
  function resetForChat(): void {
    link = { kind: "loading" };
    title = "";
    titleDraft = "";
    renaming = false;
    delivered = null;
    messagesFailed = false;
    draft = "";
    failure = "";
    editing = null;
    confirmingEnd = false;
    copied = false;
    pinned = true;
    arrivalsOn = false;
    attempted.clear();
  }

  // Only the reader's own scrolling unpins: a scroll event from a jump to
  // the bottom can land after the content has grown or shrunk again, and
  // must not read as the reader leaving.
  function trackPinned(): void {
    if (!scroller) return;
    const distance =
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    if (distance < NEAR_BOTTOM_PX) {
      pinned = true;
    } else if (performance.now() - lastReaderInput < READER_INPUT_MILLIS) {
      pinned = false;
    } else if (pinned) {
      // Scroll anchoring moves the list when a message leaves above in the
      // same frame one arrives below, which changes no size the observer sees.
      toBottom();
    }
  }

  $effect(() => {
    if (!scroller) return;
    const area = scroller;
    const noteInput = () => {
      lastReaderInput = performance.now();
    };
    const kinds = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    for (const kind of kinds) {
      area.addEventListener(kind, noteInput, { passive: true });
    }
    return () => {
      for (const kind of kinds) area.removeEventListener(kind, noteInput);
    };
  });

  // Instant, so it keeps up with the keyboard and the composer frame by
  // frame; an arriving message's own rise is the motion.
  function toBottom(): void {
    scroller?.scrollTo({ top: scroller.scrollHeight, behavior: "instant" });
  }

  // The keyboard, a growing composer, new or vanishing messages and sheets
  // all change one of these two heights.
  $effect(() => {
    if (!scroller || !content) return;
    const observer = new ResizeObserver(() => {
      if (pinned) toBottom();
    });
    observer.observe(scroller);
    observer.observe(content);
    return () => observer.disconnect();
  });

  $effect(() => {
    if (!messagesLoaded || arrivalsOn) return;
    pinned = true;
    toBottom();
    tick().then(() => {
      arrivalsOn = true;
    });
  });

  $effect(() => {
    void draft;
    if (field) fitHeight(field);
  });

  $effect(() => {
    const read = () => {
      const next = idFromHash(window.location.hash);
      if (next !== chatId) {
        resetForChat();
        chatId = next;
      }
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  });

  $effect(() => {
    const timer = setInterval(() => {
      now = Date.now();
    }, 1000);
    return () => clearInterval(timer);
  });

  $effect(() => {
    if (!chatId || !uid) return;
    link = { kind: "loading" };
    return watchChat(chatId, (latest) => {
      link = latest;
    });
  });

  $effect(() => {
    if (!chatId || !uid) return;
    return onSnapshot(
      titleRef(db(), uid, chatId),
      (snapshot) => {
        title = String(snapshot.data()?.title ?? "");
      },
      (error) => console.warn("watch title", error),
    );
  });

  $effect(() => {
    if (
      session.ready &&
      (!uid ||
        chatId === null ||
        (link.kind !== "loading" && (!composing || messagesLoaded)))
    ) {
      requestAnimationFrame(() => hideSplash());
    }
  });

  const joined = $derived(chat?.status === "JOINED");
  // Whether this member has the conversation and its composer: joined, or
  // the creator of an open invite, who may write first.
  const composing = $derived(
    joined || (chat?.status === "OPEN" && chat.creatorUid === uid),
  );

  // Someone else opening an unjoined invite's chat page (its URL shared
  // instead of the invite link) belongs on the invite, where they can join.
  $effect(() => {
    if (chat?.status === "OPEN" && uid && chat.creatorUid !== uid) {
      goto(`${BASE_PATH}/join/#${chat.id}`, { replace: true });
    }
  });

  $effect(() => {
    shell.conversation =
      configured() && !!chatId && !!session.user && chat !== null;
    return () => {
      shell.conversation = false;
    };
  });
  const lastSeq = $derived(chat?.lastSeq ?? 0);

  // Re-queried as `lastSeq` moves: the rules refuse a query whose floor is
  // behind the chat's real count.
  $effect(() => {
    if (!chatId || !uid || !composing) return;
    const watchedId = chatId;
    const watchedSeq = lastSeq;
    // After a reconnect the old query's time floor has passed, and the rules
    // refuse it, so a fresh one replaces it.
    resumes.count;
    messagesFailed = false;
    return watchMessages(
      watchedId,
      watchedSeq,
      (latest, fromServer) => {
        // A first answer from the local cache may be incomplete; it shows,
        // but only the server's counts as loaded.
        if (fromServer || delivered?.chatId !== watchedId) {
          delivered = {
            chatId: watchedId,
            lastSeq: fromServer ? watchedSeq : -1,
            messages: latest,
          };
        } else {
          delivered = { ...delivered, messages: latest };
        }
      },
      () => {
        messagesFailed = true;
      },
    );
  });

  // The recipient's first sight of a message starts its time to view, so
  // only a message actually on a visible screen is stamped.
  $effect(() => {
    if (!chatId || !uid || !composing) return;
    for (const message of visible) {
      if (
        message.senderUid !== uid &&
        message.openedAt === null &&
        !message.pending &&
        document.visibilityState === "visible"
      ) {
        const openingId = chatId;
        once(`open:${message.id}`, () => {
          const open = openWithRetries(openingId, message);
          opening.add(open);
          return open.finally(() => opening.delete(open));
        });
      }
    }
  });

  $effect(() => {
    if (!chatId) return;
    for (const message of messages) {
      if (
        message.expiresAt.toMillis() <= now ||
        message.dropsAtSeq <= lastSeq
      ) {
        once(`delete:${message.id}`, () =>
          deleteMessage(db(), chatId ?? "", message.id),
        );
      } else if (
        needsSettling(message) &&
        // The recipient stamps an unopened message first; settling it before
        // that stamp lands would race it and be refused.
        !(message.senderUid !== uid && message.openedAt === null)
      ) {
        once(`settle:${message.id}:${message.openedAt?.valueOf()}`, () =>
          settleExpiry(db(), chatId ?? "", message),
        );
      }
    }
  });

  // An unopened message still due but missing from the server's list had its
  // provisional expiry pass early (a sender's clock, or a short window); its
  // unseen record says when it is really due, which either member may set
  // without reading it.
  $effect(() => {
    if (!chatId || !uid || !chat || !messagesLoaded) return;
    const shown = new Set(messages.map((message) => message.id));
    for (const [id, entry] of Object.entries(chat.unseen ?? {})) {
      const sentAt = entry.sentAt;
      if (
        sentAt !== null &&
        !shown.has(id) &&
        entry.lookBackSeconds > 0 &&
        !isMissed(entry, chat.lastSeq, now)
      ) {
        const settlingId = chatId;
        once(`settle-unseen:${id}`, () =>
          settleFromUnseen(db(), settlingId, {
            id,
            sentAt,
            lookBackSeconds: entry.lookBackSeconds,
          }),
        );
      }
    }
  });

  // A chat that ended or is gone takes this member's title with it; the
  // `cleanUpEnded` function does the same, and this covers the moment before.
  $effect(() => {
    if (link.kind === "missing" && uid && chatId) {
      const gone = chatId;
      once(`forget:${gone}`, () => deleteDoc(titleRef(db(), uid, gone)));
    }
  });

  // The opening write carries an expiry from the device clock that the rules
  // check against the server's, so a refusal from a slightly-off clock or a
  // slow write is retried with a fresh time, a few times.
  async function openWithRetries(
    openingId: string,
    message: Message,
  ): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await markOpened(db(), openingId, message);
        return;
      } catch (error) {
        if (attempt >= OPEN_ATTEMPTS || chatId !== openingId) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1_000 * attempt));
      }
    }
  }

  function once(key: string, work: () => Promise<void>): void {
    if (attempted.has(key)) return;
    attempted.add(key);
    work().catch((error) => console.warn(key, error));
  }

  async function act(
    work: () => Promise<unknown>,
    message: string | ((error: unknown) => string),
  ): Promise<void> {
    busy = true;
    failure = "";
    try {
      await work();
    } catch (error) {
      const shown = typeof message === "string" ? message : message(error);
      console.warn(shown, error);
      failure = shown;
    } finally {
      busy = false;
    }
  }

  async function send(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!chat || !uid || busy || !messagesLoaded || !canSend(chat, uid)) return;
    if (draft.trim() === "") return;
    const sender = uid;
    pinned = true;
    toBottom();
    await act(async () => {
      await Promise.allSettled(opening);
      // Read after the wait, which a settings change or a new count may
      // have outlasted.
      const current = chat;
      const text = draft.trim();
      if (
        !current ||
        !messagesLoaded ||
        !canSend(current, sender) ||
        text === ""
      ) {
        return;
      }
      const dropping = droppedBy(messages, current.lastSeq + 1);
      await sendMessage(db(), sender, current, text, dropping);
      draft = "";
    }, "Your message wasn't sent. Check your connection and try again.");
  }

  // Enter always breaks the line; Cmd/Ctrl+Enter sends, like the button. An
  // Enter that confirms an IME composition is left alone.
  function composerKey(event: KeyboardEvent): void {
    if (event.key !== "Enter" || event.isComposing) return;
    if (event.metaKey || event.ctrlKey) {
      event.preventDefault();
      (event.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
    }
  }

  // Starts from the pending request when there is one, so a revision or a
  // counter edits what is on the table; tapping another pill while open only
  // moves the focus.
  function startEditing(
    current: Chat,
    focus: keyof TimeSettings | null = null,
  ): void {
    if (editing === null) {
      proposed = settingsOf(current.proposal ?? current);
      inviterDraft = current.inviterName ?? "";
    }
    editing = { focus };
    if (focus !== null) pinned = false;
  }

  function settingsOf(source: TimeSettings): TimeSettings {
    return {
      lookBackSeconds: source.lookBackSeconds,
      viewSeconds: source.viewSeconds,
      maxVolleys: source.maxVolleys,
    };
  }

  // What the settings sheet does: edit an open invite directly, ask anew,
  // revise your own pending request, or answer theirs with something else.
  function editMode(
    current: Chat,
  ): "invite" | "propose" | "revise" | "counter" {
    if (current.status === "OPEN") {
      return "invite";
    } else if (current.proposal === null) {
      return "propose";
    } else if (current.proposal.byUid === uid) {
      return "revise";
    } else {
      return "counter";
    }
  }

  // The settings sheet's main button. Picking exactly the current settings
  // or their request turns it into the answer that means.
  function editAction(current: Chat): {
    label: string;
    disabled: boolean;
    run: () => Promise<void>;
    failure: string | ((error: unknown) => string);
  } {
    const proposal = current.proposal;
    const id = current.id;
    const me = uid ?? "";
    if (current.status === "OPEN") {
      const name = inviterDraft.trim();
      const renamed = name !== (current.inviterName ?? "");
      const resettle = askOnJoin(current);
      return {
        label: "Save",
        disabled:
          current.lastSeq === 0
            ? sameSettings(proposed, current) && !renamed
            : resettle === null && !renamed,
        run: async () => {
          await editInvite(
            db(),
            id,
            current.lastSeq === 0 ? proposed : current,
            name,
          );
          rememberInviterName(name);
          if (resettle !== null) await resettle();
        },
        failure: (error) =>
          proposal === null && current.lastProposalAt && refused(error)
            ? "Settings can change once a minute. Try again shortly."
            : "The invite wasn't changed. Try again.",
      };
    } else if (proposal === null) {
      return {
        label: "Ask them",
        disabled: sameSettings(proposed, current),
        run: () => proposeSettings(db(), me, id, proposed),
        // The rules refuse a proposal within a minute of the last; the
        // device clock can't say whether that was the reason.
        failure: (error) =>
          current.lastProposalAt && refused(error)
            ? "Settings can change once a minute. Try again shortly."
            : "Your change wasn't sent. Try again.",
      };
    } else if (sameSettings(proposed, current)) {
      return {
        label: proposal.byUid === me ? "Withdraw request" : "Decline",
        disabled: false,
        run: () => clearProposal(db(), id),
        failure: "Your answer wasn't saved. Try again.",
      };
    } else if (proposal.byUid !== me && sameSettings(proposed, proposal)) {
      return {
        label: "Accept",
        disabled: false,
        run: () => acceptProposal(db(), id, proposal),
        failure: acceptFailure,
      };
    } else {
      return {
        label: proposal.byUid === me ? "Update request" : "Send instead",
        disabled: sameSettings(proposed, proposal),
        run: () => replaceProposal(db(), me, id, proposed),
        failure: "Your change wasn't sent. Try again.",
      };
    }
  }

  // Once an invite's first message went out under its settings, a change is
  // asked of the joiner instead: a new request, a revised one, or withdrawn
  // when the picker is back at the current settings. Null when unchanged.
  function askOnJoin(current: Chat): (() => Promise<void>) | null {
    const proposal = current.proposal;
    const me = uid ?? "";
    if (current.lastSeq === 0) {
      return null;
    } else if (proposal === null) {
      return sameSettings(proposed, current)
        ? null
        : () => proposeSettings(db(), me, current.id, proposed);
    } else if (sameSettings(proposed, current)) {
      return () => clearProposal(db(), current.id);
    } else if (sameSettings(proposed, proposal)) {
      return null;
    } else {
      return () => replaceProposal(db(), me, current.id, proposed);
    }
  }

  function refused(error: unknown): boolean {
    return (error as { code?: string }).code === "permission-denied";
  }

  // Accepting names the values seen, so the rules refuse it if the request
  // was replaced or withdrawn meanwhile. The chat as shown can't tell which:
  // until the refusal lands it still reflects the accept.
  function acceptFailure(error: unknown): string {
    return refused(error)
      ? "Their request just changed. Check it and answer again."
      : "Your answer wasn't saved. Try again.";
  }

  function accept(current: Chat, proposal: Proposal): Promise<void> {
    return act(() => acceptProposal(db(), current.id, proposal), acceptFailure);
  }

  async function saveTitle(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const next = titleDraft.trim();
    if (!uid || !chatId || next === "") return;
    const id = chatId;
    await act(async () => {
      await renameTitle(db(), uid, id, next);
      renaming = false;
    }, "The new name wasn't saved. Try again.");
  }

  // Rename always; editing an open invite; while joined, changing settings
  // (or a pending request) and ending.
  function menuItems(current: Chat): MenuItem[] {
    const items: MenuItem[] = [
      {
        label: "Rename",
        onselect: () => {
          titleDraft = title;
          renaming = true;
        },
      },
    ];
    if (current.status === "OPEN" && editing === null) {
      items.push({
        label: "Edit invite",
        onselect: () => startEditing(current),
      });
    } else if (current.status === "JOINED") {
      if (editing === null) {
        const mode = editMode(current);
        items.push({
          label:
            mode === "propose"
              ? "Change settings"
              : mode === "revise"
                ? "Change your request"
                : "Suggest something else",
          onselect: () => startEditing(current),
        });
      }
      items.push({
        label: "End chat",
        danger: true,
        onselect: () => {
          confirmingEnd = true;
        },
      });
    }
    return items;
  }

  async function copyLink(url: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch (error) {
      console.warn("copy", error);
    }
  }

  // The share sheet must open within the tap, so nothing is awaited first.
  async function shareInvite(url: string): Promise<void> {
    try {
      await navigator.share({ ...inviteShare(chat?.inviterName ?? ""), url });
    } catch (error) {
      // Closing the sheet is a choice, not a failure.
      if (error instanceof DOMException && error.name === "AbortError") return;
      console.warn("share", error);
      await copyLink(url);
    }
  }

  // An invite's first message shows on the invite page, and its clock starts
  // when it's sent, not when they join.
  function firstMessageHint(current: Chat): string {
    const shown =
      "Anyone with the link can read it on the invite until someone joins";
    const life =
      current.lookBackSeconds === 0
        ? `${shown}.`
        : `${shown}, and it disappears ${optionLabel("lookBackSeconds", current.lookBackSeconds)} after you send it, joined or not.`;
    return current.viewSeconds === 0
      ? life
      : `${life} The ${optionLabel("viewSeconds", current.viewSeconds)} to read starts when they open it in the chat.`;
  }

  function timer(message: Message): { text: string; share: number } | null {
    const secondsLeft = (message.expiresAt.toMillis() - now) / 1000;
    if (message.openedAt !== null && message.viewSeconds > 0) {
      return {
        text: `Gone in ${countdown(secondsLeft)}`,
        share: Math.min(1, Math.max(0, secondsLeft / message.viewSeconds)),
      };
    } else if (message.dropsAtSeq === lastSeq + 1) {
      return { text: "Goes when the next message is sent", share: -1 };
    } else if (!message.expiresAt.isEqual(FOREVER) && secondsLeft <= 86_400) {
      return { text: `Leaves history in ${countdown(secondsLeft)}`, share: -1 };
    } else {
      return null;
    }
  }
</script>

{#if !configured()}
  <NotConfigured />
  <DeadEnd heading="Chats open here once volley is connected." />
{:else if chatId === null}
  <DeadEnd heading="This chat link is incomplete." />
{:else if !session.ready || chatId === undefined}
  <p class="loading text-muted">Loading…</p>
{:else if !session.user}
  <Sheet><SignIn /></Sheet>
{:else if link.kind === "loading"}
  <p class="loading text-muted">Loading…</p>
{:else if link.kind === "missing"}
  <DeadEnd heading="This chat has ended.">
    <p>Its messages are deleted and the link no longer works.</p>
    <a class="font-semibold text-rose" href="{BASE_PATH}/">Go to your chats</a>
  </DeadEnd>
{:else if link.kind === "taken"}
  <DeadEnd heading="This invite is taken.">
    <p>Someone else already opened it.</p>
  </DeadEnd>
{:else if link.kind === "error" || chat === null}
  <DeadEnd heading="This chat didn't load.">
    <p>Check your connection and reload the page.</p>
  </DeadEnd>
{:else if chat.status === "OPEN" && chat.creatorUid !== uid}
  <p class="loading text-muted">Opening the invite…</p>
{:else}
  <div class="flex min-h-0 flex-1 flex-col" in:soften|global>
    <div class="flex shrink-0 flex-col gap-3 pt-3 pb-2">
      <div class="-ml-2 flex min-h-12 items-center gap-1">
        <a
          class="flex size-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-sunk hover:text-ink"
          href="{BASE_PATH}/"
        >
          <span class="sr-only">All chats</span>
          <svg
            viewBox="0 0 24 24"
            class="size-6"
            fill="none"
            stroke="currentColor"
            stroke-width="2.25"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </a>
        {#if renaming}
          <form
            class="flex min-w-0 flex-1 items-center gap-2"
            onsubmit={saveTitle}
            in:soften={{ duration: 120 }}
          >
            <input
              {@attach (input) => input.focus()}
              class="h-12 min-w-0 flex-1 rounded-2xl border border-line bg-sunk px-4 font-display text-[1.375rem] focus:border-rose focus:outline-none"
              aria-label="Name for this chat"
              maxlength="80"
              bind:value={titleDraft}
            >
            <Button
              type="submit"
              variant="ink"
              class="px-4"
              disabled={busy || titleDraft.trim() === ""}
            >
              Save
            </Button>
            <Button
              variant="quiet"
              class="px-3"
              onclick={() => (renaming = false)}
            >
              Cancel
            </Button>
          </form>
        {:else}
          <h1
            class="min-w-0 flex-1 truncate font-display text-[2rem] leading-tight"
          >
            {title || "Chat"}
          </h1>
          <OptionsMenu label="Chat options" items={menuItems(chat)} />
        {/if}
      </div>
      <SettingsPills
        settings={chat}
        requested={chat.proposal}
        onselect={composing ? (key) => startEditing(chat, key) : undefined}
      />
    </div>
    <div
      class="-mx-4 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4"
      bind:this={scroller}
      onscroll={trackPinned}
      data-testid="conversation"
    >
      <div
        class="flex flex-col gap-5 pt-2 pb-3 {chat.status === "OPEN"
          ? ""
          : "mt-auto"}"
        bind:this={content}
      >
        {#if chat.status === "OPEN"}
          {const url = $derived(shareUrl(window.location.origin, chat.id))}
          <Sheet class="flex flex-col gap-4">
            <h2 class="font-display text-[1.5rem] leading-tight">
              Send this invite link to one person.
            </h2>
            <p class="text-muted">
              The first to open it joins, and after that it only works for the
              two of you.
            </p>
            <input
              class="h-12 rounded-2xl border border-line bg-sunk px-4 text-sm text-muted"
              aria-label="Invite link"
              readonly
              value={url}
              onfocus={(event) => event.currentTarget.select()}
            >
            {#if canShare}
              <Button wide onclick={() => shareInvite(url)}
                >Share invite</Button
              >
              <Button variant="quiet" wide onclick={() => copyLink(url)}>
                {copied ? "Copied" : "Copy invite link"}
              </Button>
            {:else}
              <Button wide onclick={() => copyLink(url)}>
                {copied ? "Copied" : "Copy invite link"}
              </Button>
            {/if}
            <p class="text-sm text-muted">
              {chat.inviterName
                ? `It says it's from ${chat.inviterName}.`
                : "It doesn't say who it's from."}
            </p>
            <Button
              variant="quiet"
              wide
              disabled={editing !== null}
              onclick={() => startEditing(chat)}
            >
              Edit invite
            </Button>
            <Button
              variant="danger"
              wide
              disabled={busy}
              onclick={() =>
                act(async () => {
                  await cancelChat(db(), session.user?.uid ?? "", chat.id);
                  await goto(`${BASE_PATH}/`);
                }, "The invite wasn't cancelled. Try again.")}
            >
              Cancel invite
            </Button>
          </Sheet>
        {/if}
        {#if chat.status !== "OPEN" || timeline.length > 0}
          <ol class="flex flex-col gap-3" aria-label="Messages">
            {#each timeline as item (item.id)}
              {#if item.kind === "missed"}
                <li
                  class="flex items-center gap-3 py-1 text-sm text-muted"
                  data-testid="missed"
                  in:rise={{ enabled: arrivalsOn }}
                >
                  <span class="h-px flex-1 bg-line"></span>
                  <span class="italic">
                    {item.senderUid === uid
                      ? "Your message expired before they saw it"
                      : "A message expired before you saw it"}
                  </span>
                  <span class="h-px flex-1 bg-line"></span>
                </li>
              {:else}
                {const message = $derived(item.message)}
                {const mine = $derived(message.senderUid === uid)}
                {const clock = $derived(timer(message))}
                <li
                  class="flex flex-col gap-1 {mine
                    ? "items-end"
                    : "items-start"}"
                  in:rise={{ enabled: arrivalsOn }}
                  out:unfold={{ duration: 260 }}
                >
                  <p
                    class="max-w-[82%] whitespace-pre-wrap break-words rounded-[1.375rem] px-4 py-2.5 text-[1.0625rem] leading-snug {mine
                      ? "rounded-br-md bg-mine text-on-mine"
                      : "rounded-bl-md bg-theirs text-on-theirs shadow-[0_1px_0_var(--color-line)]"}"
                  >
                    {message.text}
                  </p>
                  {#if clock}
                    <span
                      class="flex items-center gap-2 px-1 text-xs text-muted"
                    >
                      {#if clock.share >= 0}
                        <span
                          class="h-1 w-12 overflow-hidden rounded-full bg-line"
                        >
                          <span
                            class="block h-full rounded-full bg-rose transition-[width] duration-1000 ease-linear"
                            style:width="{clock.share * 100}%"
                          ></span>
                        </span>
                      {/if}
                      {clock.text}
                    </span>
                  {/if}
                </li>
              {/if}
            {:else}
              <li class="py-8 text-center text-muted" in:soften>
                {#if !messagesLoaded}
                  <span class="loading">Loading…</span>
                {:else if chat.lastSeq === 0}
                  No messages yet. Either of you can go first.
                {:else}
                  Nothing left to read. Earlier messages have disappeared.
                {/if}
              </li>
            {/each}
          </ol>
        {/if}

        {#if chat.proposal && editing === null}
          {const proposal = $derived(chat.proposal)}
          {const theirs = $derived(proposal.byUid !== uid)}
          {const replaced = $derived(
            chat.lastProposalAt != null &&
              proposal.at !== null &&
              !proposal.at.isEqual(chat.lastProposalAt),
          )}
          <div transition:unfold>
            <Sheet tone="rose" class="flex flex-col gap-3">
              <h2 class="font-display text-[1.375rem] leading-tight">
                {theirs
                  ? replaced
                    ? "They changed the request"
                    : "They want to change the settings"
                  : "You asked to change the settings"}
              </h2>
              <dl class="flex flex-col gap-1">
                {#each SETTING_GROUPS as group (group.key)}
                  {#if proposal[group.key] !== chat[group.key]}
                    <div
                      class="flex flex-wrap items-baseline justify-between gap-x-4"
                    >
                      <dt class="text-muted">{group.name}</dt>
                      <dd>
                        <span class="text-muted line-through">
                          {optionLabel(group.key, chat[group.key])}
                        </span>
                        <span class="font-semibold">
                          {optionLabel(group.key, proposal[group.key])}
                        </span>
                      </dd>
                    </div>
                  {/if}
                {/each}
              </dl>
              <p class="text-sm text-muted">
                {chat.status === "OPEN"
                  ? "They'll be asked to answer it once they join."
                  : `Nobody can send until ${theirs ? "you answer" : "they answer"}.`}
              </p>
              <div class="flex flex-wrap gap-2">
                {#if theirs}
                  <Button
                    variant="ink"
                    disabled={busy}
                    onclick={() => accept(chat, proposal)}
                  >
                    Accept
                  </Button>
                  <Button
                    variant="quiet"
                    disabled={busy}
                    onclick={() =>
                      act(
                        () => clearProposal(db(), chat.id),
                        "Your answer wasn't saved. Try again.",
                      )}
                  >
                    Decline
                  </Button>
                  <Button
                    variant="quiet"
                    disabled={busy}
                    onclick={() => startEditing(chat)}
                  >
                    Suggest something else
                  </Button>
                {:else}
                  <Button
                    variant="ink"
                    disabled={busy}
                    onclick={() =>
                      act(
                        () => clearProposal(db(), chat.id),
                        "Your change wasn't withdrawn. Try again.",
                      )}
                  >
                    Withdraw
                  </Button>
                  <Button
                    variant="quiet"
                    disabled={busy}
                    onclick={() => startEditing(chat)}
                  >
                    Change
                  </Button>
                {/if}
              </div>
            </Sheet>
          </div>
        {/if}

        <div class="flex flex-col gap-3">
          {#if editing !== null}
            {const mode = $derived(editMode(chat))}
            {const action = $derived(editAction(chat))}
            <div transition:unfold>
              <Sheet class="flex flex-col gap-5">
                <h2 class="font-display text-[1.375rem] leading-tight">
                  {mode === "invite"
                    ? "Edit the invite"
                    : mode === "propose"
                      ? "Change the settings"
                      : mode === "revise"
                        ? "Change your request"
                        : "Suggest something else"}
                </h2>
                {#if mode === "invite"}
                  <Field
                    label="Your name"
                    placeholder="Sam"
                    note="Optional. Shown on the invite so they know it's you."
                    maxlength={INVITER_NAME_MAX}
                    bind:value={inviterDraft}
                  />
                {/if}
                <SettingsPicker bind:value={proposed} focus={editing.focus} />
                <p class="text-sm text-muted">
                  {mode === "invite"
                    ? chat.lastSeq === 0
                      ? "Changes the invite right away, even if they have it open."
                      : "Your message went out under the current settings, so a change is asked of them once they join."
                    : mode === "propose"
                      ? "Sending pauses until they answer."
                      : mode === "revise"
                        ? "Your new version replaces the one they see."
                        : "Your suggestion replaces theirs, and they answer it."}
                </p>
                <div class="flex gap-2">
                  <Button
                    variant="ink"
                    disabled={busy || action.disabled}
                    onclick={() =>
                      act(async () => {
                        await action.run();
                        editing = null;
                      }, action.failure)}
                  >
                    {action.label}
                  </Button>
                  <Button variant="quiet" onclick={() => (editing = null)}>
                    Never mind
                  </Button>
                </div>
              </Sheet>
            </div>
          {/if}

          {#if confirmingEnd}
            <div transition:unfold>
              <Sheet class="flex flex-col gap-3">
                <h2 class="font-display text-[1.375rem] leading-tight">
                  End this chat for both of you?
                </h2>
                <p class="text-muted">
                  Every message is deleted and the link stops working. This
                  can't be undone.
                </p>
                <div class="flex gap-2">
                  <Button
                    variant="primary"
                    disabled={busy}
                    onclick={() =>
                      act(async () => {
                        await endChat(db(), uid ?? "", chat.id);
                        await goto(`${BASE_PATH}/`);
                      }, "The chat wasn't ended. Try again.")}
                  >
                    End chat
                  </Button>
                  <Button
                    variant="quiet"
                    onclick={() => (confirmingEnd = false)}
                  >
                    Keep it
                  </Button>
                </div>
              </Sheet>
            </div>
          {/if}
        </div>
      </div>
    </div>
    {#if composing}
      <div
        class="composer relative -mx-4 flex shrink-0 flex-col gap-2 bg-bg px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]"
        data-testid="composer"
      >
        <Toast
          class="absolute inset-x-4 bottom-full mb-2"
          message={failure ||
            (messagesFailed
              ? "Messages didn't load. Check that this device's clock is right, then reload."
              : "")}
          lasting={failure === "" && messagesFailed}
          ondismiss={() => {
            failure = "";
            messagesFailed = false;
          }}
        />
        <div class="flex items-center gap-2.5">
          <TurnMark turn={turnSide(chat, uid ?? "")} />
          <p
            class="font-display text-[1.125rem] leading-none {canSend(
              chat,
              uid ?? "",
            )
              ? "text-rose"
              : "text-muted"}"
            data-testid="turn"
          >
            {#key turnSide(chat, uid ?? "")}
              <span in:soften>
                {#if chat.status === "OPEN"}
                  {chat.lastSeq === 0
                    ? "Write first, if you like"
                    : missedMessages(chat, now).length > 0
                      ? "Your message expired before anyone joined."
                      : "Sent. It shows on the invite."}
                {:else if chat.proposal}
                  Paused for a settings change
                {:else if chat.lastSenderUid === uid}
                  Sent. Their turn.
                {:else}
                  Your turn
                {/if}
              </span>
            {/key}
          </p>
        </div>
        {#if chat.status === "OPEN" && chat.lastSeq === 0}
          <p class="text-sm text-muted" data-testid="first-hint">
            {firstMessageHint(chat)}
          </p>
        {/if}
        <form class="flex items-end gap-2" onsubmit={send}>
          <textarea
            class="block field-sizing-content max-h-[8.5rem] min-h-12 w-full min-w-0 flex-1 scroll-py-3 resize-none overflow-y-auto overscroll-contain rounded-[1.5rem] border border-line bg-surface py-3 pr-4 pl-5 text-[1.0625rem] leading-[1.375rem] placeholder:text-faint focus:border-rose focus:outline-none disabled:bg-sunk"
            aria-label="Message"
            maxlength="2000"
            enterkeyhint="enter"
            placeholder={chat.status === "OPEN"
              ? chat.lastSeq === 0
                ? "Say hi, so they know what this is"
                : "They reply once they join"
              : chat.proposal
                ? chat.proposal.byUid === uid
                  ? "Waiting for them to answer your change"
                  : "Answer the settings change first"
                : canSend(chat, uid ?? "")
                  ? "Write your message"
                  : "Wait for their reply"}
            bind:value={draft}
            bind:this={field}
            onkeydown={composerKey}
            readonly={busy}
            disabled={!canSend(chat, uid ?? "")}
          ></textarea>
          <!-- Taking no focus on tap keeps the keyboard up through the send. -->
          <button
            type="submit"
            onmousedown={(event) => event.preventDefault()}
            class="flex size-12 shrink-0 items-center justify-center rounded-full bg-rose text-on-rose transition-colors hover:bg-rose-ink disabled:bg-line disabled:text-faint"
            aria-label="Send"
            disabled={!canSend(chat, uid ?? "") ||
              busy ||
              !messagesLoaded ||
              draft.trim() === ""}
          >
            <svg
              viewBox="0 0 24 24"
              class="size-5"
              fill="none"
              stroke="currentColor"
              stroke-width="2.25"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M12 19V5M5 12l7-7 7 7" />
            </svg>
          </button>
        </form>
      </div>
    {/if}
  </div>
  {#if !composing}
    <Toast
      class="fixed inset-x-4 bottom-6 mx-auto max-w-md"
      message={failure}
      ondismiss={() => {
        failure = "";
      }}
    />
  {/if}
{/if}
