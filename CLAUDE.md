# volley

A turn-based chat app for two people. One message each, back and forth. Sign-in is a phone number and nothing else; nobody can look
anyone up, and the only way to connect is a share link. Monorepo with a SvelteKit web client
(`web/`), Firebase rules (`firebase/`) and one Cloud Function for push notifications
(`functions/`, Node 22, npm). User-facing setup lives in [README.md](./README.md);
this file is for contributors and AI sessions.

Stack and conventions follow `~/projects/kip`: SvelteKit static export (adapter-static, `out/`),
Firebase Auth + Firestore, Tailwind v4 semantic tokens (`src/app.css`), Biome + svelte-check, Bun,
rules tests with `@firebase/rules-unit-testing` on the emulator, Playwright e2e against emulators.

## Firestore schema

```
chats/{chatId}                 { creatorUid, joinerUid (null until joined), members: [creator] | [creator, joiner],
                                 status: "OPEN" | "JOINED" | "ENDED",
                                 lookBackSeconds, viewSeconds, maxVolleys,   # 0 = off; values limited to the picker's menu
                                 lastSenderUid, lastMessageId, lastSentAt,   # the turn; null before the first message
                                 lastSeq,             # messages ever sent; 0 before the first
                                 unseen: { [messageId]: { seq, senderUid, sentAt, lookBackSeconds, dropsAtSeq } },
                                                      # sent but not yet opened; missed ones stay for good
                                 seen: null | { messageId, sentAt, openedAt, lookBackSeconds, viewSeconds },
                                                      # the latest first open, copied so the list can tell its expiry
                                 proposal: null | { byUid, lookBackSeconds, viewSeconds, maxVolleys, at },
                                 lastProposalAt,      # null until the first proposal; one a minute per chat;
                                                      # a replaced proposal's `at` differs from it
                                 createdAt, joinedAt,
                                 inviterName }        # OPEN only: the name the invite shows as its sender,
                                                      # 0..40 chars, trimmed, "" for none; the join deletes it
                                 # chatId is the share link's secret (Firestore auto id, 20 random chars)
                               { status: "ENDED", endedAt }   # what an ended or cancelled chat becomes, for good
chats/{chatId}/messages/{id}   { senderUid, text (1..2000), sentAt,
                                 expiresAt,           # TTL field; FOREVER (9999-12-31) when nothing expires it
                                 openedAt,            # null until the recipient first sees it
                                 seq,                 # chat.lastSeq + 1 at send
                                 dropsAtSeq,          # seq + maxVolleys, or NEVER_DROPS (2^53 - 1) when off
                                 lookBackSeconds, viewSeconds, maxVolleys }   # copied from the chat at send
users/{uid}/chats/{chatId}     { title (1..80), createdAt }   # each member's PRIVATE name for the chat, renamable
                                 # by its owner any number of times; also the index their chat list reads
users/{uid}/devices/{token}    { token, createdAt }   # one per device with notifications on; owner-only;
                                 # the id must look like an FCM token ([A-Za-z0-9_:-], 100..400 chars)
users/{uid}/pushes/{chatId}    { proposalAt }       # function-only: when it last pushed a settings change
```

Nothing stores a phone number or profile. The only name stored is the one an inviter chooses to
show on an open invite (`inviterName`), readable by anyone holding the link and deleted by the join
write. After joining, a uid is all either member learns about the other.

## Routes

All ids ride in the URL **fragment**, which browsers never send to a server, so the static host's
logs never see a share link's secret.

- `/` sign-in (phone) or the chat list.
- `/new/` "Your name" (optional, shown on the invite, remembered on this device in
  `localStorage` by `src/lib/inviter-name.ts`), "Who's this for?" (the creator's title) and the
  time settings; mints the link.
- `/join/#<chatId>` the share link, readable signed out: "Sam invited you to a volley." (or
  "You've been invited to a volley." without a name), the creator's first message if they wrote
  one, the settings, then sign-in, or "Save this chat as" (prefilled with the inviter's name) and
  Join. A member is sent on to the chat; a non-member of a joined chat sees "This invite is
  taken"; an ended or cancelled one reads "This invite no longer works".
- `/chat/#<chatId>` the conversation, or (creator, while OPEN) the link to share or copy, Edit
  invite, Cancel, and a composer for an optional first message.

## Design decisions

- **Gated on a blank config.** `firebaseConfig` in `web/src/lib/firebase.ts` is blank until the
  real project exists. `configured()` is false, so no Firebase code runs, sign-in is disabled and
  every page shows a "not connected" notice but stays browsable. `VITE_EMULATORS=1` (dev only,
  folded out of builds by `import.meta.env.DEV`) swaps in a fake config for project `demo-volley`.

- **Phone-only, enforced.** `signedIn()` in the rules requires a `phone` identity on the token, so
  an anonymous or scripted email account minted on the public API key can do nothing a signed-out
  visitor can't: read an open invite whose link it holds.

- **The link is a capability.** `get` on a chat is allowed to anyone, signed in or not, while it
  is OPEN (that is how the invite page shows the inviter's name, the settings and whether they
  wrote first before sign-in), to signed-in members only afterwards, and to anyone on a missing doc
  (`resource == null`) or an ENDED tombstone so the link page can tell "gone" from "taken". `list`
  requires sign-in and the query to filter `members array-contains <me>`. While OPEN, anyone may
  also `get` (never `list`) the creator's first message (seq 1, unexpired), which the invite page
  shows; seeing it there doesn't stamp `openedAt`, so its time to view starts only when the joiner
  opens it in the chat. Joining is the one OPEN -> JOINED transition, by a non-creator, writing
  `joinerUid/members/status/joinedAt`, deleting `inviterName` (a client from before names leaves
  it, which the rules still accept, as they accept its create without one), and writing back the
  three settings
  it showed: they must be unchanged, so a join made after the creator changed them is refused
  ("The settings just changed. Check them and join again."). The joiner's title comes in the same
  batch (`existsAfter`). Creating likewise requires the creator's title in the same batch.

- **An open invite can change and can carry a first message.** Its creator may change
  `inviterName` directly while OPEN, and the three settings too until the first message
  (`editInvite`, the rules' `editsInvite()`), from the pills or Edit invite, since nobody else has
  agreed to anything yet. Once message #1 went out under the settings, the same sheet saves a
  settings change as an ordinary proposal (`proposes()` allows the creator while OPEN with
  `lastSeq > 0`, same shape and once-a-minute limit), which they can revise or withdraw. The join
  leaves it pending, so the joiner joins under the current settings, sees the message, then
  answers the request as usual; the invite page says "Sam also wants to change …". Nothing pushes
  while OPEN, and joining with a request pending pushes nothing either. They may also send message #1 while
  OPEN (`sends()` and the message create rule allow it when `lastSeq == 0`); its clocks start at
  send like any other's, which the composer says. The share sheet's words name the inviter when
  there is a name (`inviteShare` in `src/lib/site.ts`); the link and its static preview never do.

- **Titles are private.** They live under `users/{uid}/chats`, readable and deletable only by
  their owner. Ending clears the other member's with the `tidyChat` function.

- **Tick-tock turns are enforced by two mutually checking rules.** A send is one batch: create the
  message, update the chat's `lastSenderUid/lastMessageId/lastSentAt`. The message rule requires
  the chat before the batch to be JOINED, proposal-free and not last sent by you, and the chat
  after the batch (`getAfter`) to name you and this message. The chat rule requires the named
  message not to exist before (`!exists`) and to exist after (`existsAfter`) with you as sender. So
  neither half can be written alone, and an old message id can't be replayed to pass the turn.

- **Expiry.** `expiresAt` is the earlier of `sentAt + lookBack` and `openedAt + view`
  (`dueAt` in both the rules and `src/lib/expiry.ts`, to the nanosecond, because the rules
  compare for equality). No limit ("Forever", "No limit", "All" in the pickers) is `0`, and a
  message nothing expires gets `FOREVER = 9999-12-31T00:00:00Z`: a real timestamp, so the TTL
  policy accepts the field and `expiresAt > request.time` treats it like any other. Null would
  have been dropped by the range query and can't be compared in rules.

  A client can't name the server's clock, so `expiresAt` is written in two steps:
  1. At send it is **provisional**: device time + ¾ of the look-back (`provisionalExpiry`). The
     rule requires it in `[request.time + lookBack/2, request.time + lookBack]` (exactly FOREVER
     with look-back off), so a sender can neither extend a message's life nor make it expire
     before it can be read, and a device clock off by up to a quarter of the look-back (15 min
     at the shortest, 1 h) still sends.
  2. Either member's client then **settles** it: an update changing only `expiresAt`, which must
     equal `dueAt(stored fields)` exactly, and only while that true due time is still ahead (so it
     can't extend a message or revive one truly expired). An update needs no read, so a
     provisional expiry that passed early (a sender's clock running behind) can still be put
     right: the recipient's client settles any unopened message the chat's unseen record says is
     still due but that the server didn't list (`settleFromUnseen`). Both clients settle.

  `openedAt` is stamped by the recipient only, once, only on an unexpired message, and must equal
  `request.time` (`serverTimestamp()`). With a time to view, the same write must bring
  `expiresAt` into `[min(request.time + view/2, look-back due), dueAt(after the stamp)]`, mirroring
  the send window so the recipient can't cut a message short; the client writes device time + ¾
  of the time to view (`openedExpiry`), so the view clock holds even if nobody settles it. A
  refused open (a clock off by more than a quarter, or a slow write) is retried with a fresh time,
  up to three attempts. Without one, `expiresAt` stays.

- **Max volleys** ("Messages kept": 1, 3, 5, 10, 25 or off) is enforced with a counter. A send
  steps `chat.lastSeq` by one in the same batch and numbers the message `seq = lastSeq + 1`; the
  message stores `dropsAtSeq = seq + maxVolleys` (or `NEVER_DROPS`, the largest integer a JS
  client writes exactly, when off). A message is readable only while
  `dropsAtSeq > chat.lastSeq`. Like the time settings, the limit is copied onto each message at
  send, so an accepted change applies to messages sent afterwards: lowering it to 1 doesn't hide
  messages sent under 5 until their own limit is reached. The send batch also deletes the
  messages it pushes out (`droppedBy`), which the delete rule allows by comparing `dropsAtSeq`
  with `getAfter(chat).lastSeq`; clients delete any dropped message they still hold.

- **Missed messages outlive their docs.** Each send adds an `unseen` record to the chat, copied
  exactly from what decides the message's life (server send time, look-back, `dropsAtSeq`), and
  only the recipient's first open removes it: `markOpened` stamps `openedAt` and deletes the record
  in one batch, each half checking the other (`opens()`), and records the message's times as `seen`.
  The open is refused once the message has expired or dropped, so a record whose look-back has
  passed, or whose `dropsAtSeq <= lastSeq`, marks a message that disappeared unseen, even after
  the client or TTL deletes the doc. Neither member can fake one (the send rule checks every
  field) or hide one (no other write may touch `unseen`). The time to view never applies, since
  it only starts at opening. Both sides see a note at that point in the chat, and the list row
  says "Missed a message" / "They missed your message" while it's still the latest. Records are
  never pruned, so a chat with many missed messages grows by one small entry each.

- **Chat list order** (`compareChats` in `src/lib/status.ts`), fixed: your turn first (a settings
  change to answer counts), unread (their latest not yet opened) before read, each soonest to
  disappear first, then those with nothing disappearing by newest message; a missed message
  counts as read. The list reads only chat docs, so an unread message's time comes from its
  `unseen` record and a read one's from `seen`; the count limit only moves when you send, so it
  never counts. Then their turn (your own pending change counts), the one you last sent to
  first; then invites nobody has opened, newest first; then ended. Rows read e.g. "Your turn ·
  Unread · gone in 3h"

- **Phone entry** is +1 only: a fixed `+1` beside a number field. The field drops everything but
  digits and reformats as it's typed (`formatPhone`: `(202) 555-0123`), keeping the caret after
  the same digit; a backspace over a space, bracket or dash takes the digit before it. "Text me a
  code" waits for exactly ten digits, and more than ten is an error under the field (no leading 1
  is stripped). The number sent is `+1` and the digits (`phoneNumber`).

- **Reads of expired or dropped messages are refused** (`expiresAt > request.time` and
  `dropsAtSeq > chat.lastSeq` in the read rule), so every query must filter on both. The
  `dropsAtSeq` floor is the chat's `lastSeq` as the client last saw it; a stale one is refused,
  so the chat screen re-queries each time `lastSeq` moves. Two range filters need the composite
  index in `firebase/firestore.indexes.json` (`dropsAtSeq`, `expiresAt`), deployed with the
  rules; the emulator doesn't need it, so it is untested locally.

  For `expiresAt`, the client floor is device time + a lead
  (`QUERY_LEADS_MILLIS`: 2 s, then 60 s, then 10 min after each refusal), since a device clock
  running slow would otherwise ask for possibly-expired docs and be refused. Results are sorted
  by `sentAt` client-side.

- **Deletion.** Clients delete expired messages they hold (rules allow a member to delete a
  message whose `expiresAt <= request.time`) and hide them locally the moment they expire. The
  rest are removed by the **TTL policy on `expiresAt`** (see README); TTL typically deletes within
  24 h of expiry, which is fine because reads are already refused.

- **Proposals** (`chat.proposal`) carry no message and don't touch the turn. One always carries
  all three settings. Either member may propose while none is pending (and only an actual change),
  as may the creator of an OPEN invite that has its first message.
  While one is pending, the message rule refuses all sends, and it can be **replaced** in place by
  a different one (`replaceProposal`): the proposer revising their own, or the other member
  countering it ("Suggest something else"), which then waits on the first. Accept: only the
  non-proposer, writing exactly the proposed settings and `proposal: null`, so accepting a version
  replaced meanwhile is refused (the app says "Their request just changed"); new settings apply
  to messages sent afterwards because each message copies the settings at send (and the create
  rule requires the copy to match). Decline and withdraw are the same write (`proposal: null`,
  settings unchanged), allowed to either member. A new proposal pushes to the other member, so
  the rules allow one a minute per chat (`lastProposalAt`, which only a new proposal writes; the
  app shows "once a minute" when the server refuses one). A replacement isn't limited: a revision
  pushes nothing, and a counter pushes "Suggested different settings" to the first proposer. The
  function skips a new proposal's push to a member it pushed a new proposal to about that chat in
  the last minute; a counter always goes, since the chat then waits on its recipient and it only
  answers their own request. New and replacing proposals share one rule function (`proposes()`), because a refused
  update evaluates every branch of the update rule and a separate function pushed that past
  Firestore's limit of 1000 expressions.

- **Ending** (`endChat` in `src/lib/writes.ts`) replaces the chat, in one write, with a bare
  `{ status: "ENDED", endedAt }` tombstone and deletes the ender's own title. The rules allow
  exactly that shape, from JOINED by a member or from OPEN by its creator (**cancelling** an
  unjoined link is the same write), and never a delete of a chat. With no `members` left, nobody
  can read the messages; with the doc still there, the id can never be created again to reach
  them; and the link reads "This invite no longer works". The `tidyChat` function
  (`functions/src/tidy.ts`) then deletes every message (`recursiveDelete`) and both members'
  titles. Clients can't delete an ended chat's messages; TTL is the backstop. A client that finds
  its chat ended or gone deletes its own title too (the chat screen, and the home screen's sweep),
  covering the moment before the function runs. Only a server answer counts as ended or gone:
  offline, the local cache may simply lack the chat. `tidyChat` retries on failure; every step is
  safe to repeat.

- **Unseen records don't pile up.** `tidyChat` deletes unseen records of messages missed (expired
  or dropped unopened) and sent over 14 days ago, so a chat document can't grow without end; the
  "expired before they saw it" note lasts at least a week. Message ids must be 20-character
  Firestore auto ids, which also keeps each record small.

- **Defaults** for a new link: one week of history, 5 messages kept, no read timer
  (`DEFAULT_SETTINGS`).

- **Sending first is a race.** Before anyone has sent, both members of a joined chat may send; the second batch to
  land is refused (its `lastSeq` is stale), its text stays in the composer and the screen says it
  wasn't sent. A send that fails is checked against the server first (`getDocFromServer`): a batch
  the SDK resends after a dropped connection is refused when the first attempt landed, and that
  counts as sent. A reply also waits for this screen's opens still in flight, since it may drop
  the message it answers, after which the open is refused and the message reads as missed.

- **Push notifications** (`functions/src/index.ts`, `notifyTurn`): a v2 Firestore trigger on chat
  updates. A step in `lastSeq` tells the other member "Your turn"; a proposal appearing tells the
  other member "Wants to change the settings", and a counter (the proposer changing hands) tells
  the first proposer "Suggested different settings"; nothing else notifies, and nothing does once a chat
  isn't JOINED. Tokens go out in multicasts of 500; one failing doesn't stop the rest. The decision
  and the reads (the recipient's own title, their device tokens) live in `notifyChange`
  (`functions/src/notify.ts`) behind a `Sender` seam, so `functions/test` drives it on the Firestore
  emulator with a fake sender; the real one sends a data-only FCM message and deletes tokens FCM
  reports as dead. Payloads carry the chat id, the recipient's title and the status line, never
  message text. `web/static/sw.js` builds the notification itself and shows one for every push
  (Safari revokes permission otherwise), tagged by chat id so they replace each other, opening
  `/chat/#<id>` on tap; it does nothing else (no caching). Android's status bar shows its `badge`,
  `static/badge-96.png`: the logo's two bars in white on transparent, rendered from
  `static/badge.svg` with `rsvg-convert`. The web side (`src/lib/push.svelte.ts`,
  `notify-control.svelte`) offers "Turn on notifications" on the chat list (a tap, then permission,
  then an FCM token saved under `users/{uid}/devices`), a way to turn them off, and in an iPhone or
  iPad browser tab explains Add to Home Screen instead, since iOS only pushes to installed web apps.
  The steps depend on the browser (`iosBrowser`): Safari (Share, found in the menu beside the
  address since iOS 26, then Add to Home Screen under the share sheet's View More), another
  browser (its Share menu; Chrome, Firefox and Edge can add to the Home Screen too), or a browser
  inside another app (no Safari token in the user agent, or the Google app), which can't, so it
  says to open Safari.
  Each says the person signs in again in the installed app, which has its own storage. Blocked on
  iOS points at Settings › Notifications.
  Turning on gives up after 20 s waiting for the token (an installed iPhone app's `getToken` can
  hang after subscribing) and shows the usual "couldn't be turned on" line.
  Signing out deletes this device's record and its FCM token side by side first, waiting at most
  two seconds (offline the record's delete can't finish),
  then signs out anyway. `VAPID_KEY` in `src/lib/firebase.ts` blank hides it all; the emulators get
  a stand-in key so the controls show, but FCM has no emulator, so turning on fails there.

- **The chat screen trusts only the server's message list.** Messages are kept tagged with the
  chat and the `lastSeq` they were queried for; until the server answers for the current count
  (`messagesLoaded`), sending is off, the empty state shows "Loading…" and the splash stays, so a
  send never computes what it drops from a stale list. Moving to another chat by its hash (a
  notification tap, back and forward) resets every piece of the previous chat's state.

- **No disk cache.** Firestore uses `memoryLocalCache`: messages are meant to disappear, so none
  are persisted to IndexedDB where they would outlive their expiry.

- **Reconnecting after the background.** A phone that suspends a tab or Home Screen app can bring
  it back with Firestore's connection dead and no error, so listeners wait forever.
  `reconnectOnResume` (`src/lib/resume.svelte.ts`, started by the layout while signed in) turns
  Firestore's network off and on when the page returns after 10 s or more hidden, or from the
  back-forward cache; listeners stay attached and listen again. The SDK itself handles `online`.
  A listener listens again with its old bounds, so the chat screen's messages query, whose
  `expiresAt` floor is a time now past, is rebuilt: it reads `resumes.count`, which each
  reconnect steps. And a refusal after the server has answered a messages query restarts the
  lead at its first step with a fresh floor, rather than stepping on as for a slow clock.
  The chat list's listeners also re-attach after an error (1 s, 5 s, then every 30 s; a refused
  read is final), and its clock catches up as soon as the page is visible.

- **Installing on Android.** `app.html` catches Chrome's `beforeinstallprompt` before the app
  loads and holds it; `src/lib/install.svelte.ts` then shows "Install volley" at the foot of the
  chat list, which opens Chrome's dialog. It never shows once installed (Chrome stops offering)
  or in a standalone window. Installing isn't needed for notifications on Android. The manifest's
  `id` is fixed at `/`.

- **Invites.** The invite sheet's main button is "Share invite" where the browser has the share
  sheet (`navigator.share`, with generic words in `INVITE_SHARE`, falling back to copying), with
  "Copy invite link" below it; elsewhere it is "Copy invite link". The chat id is in the fragment,
  so a preview can't differ per invite: `/join/` gets its own title and description
  (`INVITE_TITLE`, `INVITE_DESCRIPTION` in `src/lib/site.ts`), and every page shares
  `static/og.png`, drawn by `bun run og` (`scripts/og-image.ts`, the installed Chrome with the app's
  fonts) with everything in the middle square, since WhatsApp's small preview crops to one.

## Design

Blush paper and aubergine ink (`src/app.css` tokens, light and dark via `prefers-color-scheme`),
Young Serif for headings and chat names, Figtree for everything else. Your messages are set in the
ink on the right, theirs on white on the left. Rosé marks actions and your turn. Whose move it is
shows as words ("Your turn", "Sent. Their turn.") beside `TurnMark`
(`src/lib/components/turn-mark.svelte`): two upright bars, theirs on the left and yours on the
right, the side that moves next standing tall (rosé for you, ink for them), both at half height as a
pause while a settings change is pending, both low for an unopened link or a dead end. It sits on
the welcome screen, each chat-list row and above the composer. When the turn changes its bars ease
to their new heights over half a second (a CSS transition, so never on first paint and off under
reduced motion); it never loops. Only one raised
surface (`Sheet`) exists, for forms and decisions; lists sit on the paper with hairline dividers.
The chat screen's title row is a back button, the title, and an `OptionsMenu` (⋯) that floats below
it: Rename always; Edit invite while OPEN; while joined, Change settings (or "Change your request" /
"Suggest something else" while a request is pending) and End chat. Under it the settings show as
pills (`SettingsPills`); for a joined member, and for the creator of an OPEN invite, each is a
button that opens the settings sheet scrolled to and focused on that setting. Anyone else opening
an OPEN invite's chat page is sent to its invite page. The sheet starts from the pending request if there is one and reads
"Change the settings" (Ask them), "Change your request" (Update request) or "Suggest something
else" (Send instead); picking exactly the current settings or their request turns the button into
Withdraw request, Decline or Accept. A pill a pending request would change is outlined in rosé. Chat-screen errors float in a `Toast` just above the
composer (or at the bottom when there is none), dismissible and gone after six seconds, so nothing
in the conversation moves when one appears. Buttons say "Invite"; "link" names only the URL itself.
Sign-in failures show in place of the hint under the phone field, in words for each cause
(`src/lib/auth-errors.ts`); a failed send clears the invisible reCAPTCHA so a retry gets a fresh
one. The code field keeps only digits, signs in by itself at six, and offers Paste where the
clipboard can be read. In the composer, Enter breaks the line everywhere; Cmd/Ctrl+Enter sends, as
does the button.

The composer grows with its text from one line (48 px) to five (136 px), then scrolls inside, with
the send button staying beside the last line. `field-sizing: content` does it where supported;
`fitHeight` (`src/lib/autosize.ts`) sets the height elsewhere (iOS before 26.2, Firefox). It is
read-only, not disabled, while a send is in flight, and the send button takes no focus on tap, so
the keyboard stays up until the turn passes (or the send fails).

The chat screen is a fixed column the size of what's visible, so the on-screen keyboard never covers
it: the app header gives way to the chat's title row (`shell.conversation`,
`src/lib/shell.svelte.ts`), and only the messages scroll, between the title row and the composer.
Android Chrome shrinks the layout itself (`interactive-widget=resizes-content` in `app.html`); iOS
ignores that, so `trackViewport` (`src/lib/viewport.ts`) mirrors the visual viewport into
`--app-height` and `--app-top`, which also cancels iOS panning the page to the focused field, and
looks again after a blur because iOS 26 can miss the resize when the keyboard closes. The messages
follow their newest end on first load, on send, on arrivals and whenever the keyboard, composer or
a sheet changes a height, unless the person has scrolled more than 64 px up to read.

Motion is short and quiet (`src/lib/motion.ts`): pages cross-fade with the View Transitions API
where available; messages rise in and fold away as they disappear; sheets, banners and error lines
unfold; the menu scales in; list rows slide to their new place when the order changes; "Loading…"
shows only after 400 ms. Svelte transitions run through `element.animate()`, which the CSS
reduced-motion rule doesn't reach, so each duration goes through `calm()`.

The first paint is a splash written into `src/app.html` (plain CSS, so it shows before any script
loads): the wordmark over the two bars trading the tall position, still under reduced motion. It
lies fixed over the page and fades out (`src/lib/splash.ts`) once auth has answered, or, on the
chat list and a chat, once their data has arrived, with a six-second cap. Its colors, the
`theme-color` metas, the inline `html` background in `app.html` and the manifest's colors match
`--color-bg`. Before even that, an installed iPhone app shows a startup image instead of white: one
solid PNG per iPhone screen size and scheme (`static/startup/`, listed in
`src/lib/startup-images.ts`, drawn by `bun run startup-images`, linked by the root layout). iOS
reads them, and the Home Screen icon (`static/apple-touch-icon.png`, `icon.svg` drawn square and
opaque), when the app is added, so an existing install keeps what it had.

## Commands

All from `web/`. The emulators need JDK 25 or newer: `export JAVA_HOME=/opt/homebrew/opt/openjdk` and
put `$JAVA_HOME/bin` on `PATH` if `java` isn't found.

```sh
bun install
bun run lint      # svelte-check --fail-on-warnings + biome check
bun run test      # pure unit tests (tests/time.test.ts, tests/auth-errors.test.ts)
bun run rules     # Firestore rules suite (tests/rules.test.ts) on the emulator, project demo-volley-rules
bun run e2e       # Playwright, two/three browser contexts, against `bun dev:emulated` (port 3001)
bun run export    # static build into out/
bun run og        # redraws static/og.png in the installed Chrome, then shrinks it (oxipng)
bun run startup-images  # redraws static/startup/, the iPhone launch images
bun run screens   # builds, then screenshots every screen and state into $SHOTS_DIR (default e2e/shots/)
bun dev:emulated  # dev server on :3001 against Auth + Firestore emulators (project demo-volley)
                  # (--bypass-lock, so it runs beside a `bun dev` on :5173)
```

From `functions/`: `npm ci`, `npm run lint` (tsc --noEmit), `npm run export` (build to `lib/`),
`npm test` (the notification handler on the Firestore emulator, with bun).

`rules` and `e2e` both use ports 8080 and 9099; run one at a time. The e2e global setup refuses to
run unless the app on :3001 shows the "Emulated backend" badge. Phone codes come from the Auth
emulator's `verificationCodes` endpoint.

`bun dev` (no emulators) talks to the real project. Phone auth's reCAPTCHA refuses localhost, so
dev builds turn app verification off (`appVerificationDisabledForTesting`, in `auth()` in
`src/lib/firebase.ts`; production builds drop it). Only numbers listed under "Phone numbers for
testing" in the console's Authentication sign-in method settings can sign in that way.

`screens` (`e2e/screens.ts`, `e2e/screens.config.ts`) drives three people through the whole flow
at 390 px wide, light and some dark, and writes `index.json` (`file`, `step`, `caption`) next to
the PNGs. It also previews the production build on :4520, the only place the unconfigured notice
shows.

## Deploy

`.github/workflows/build.yml` (lint, unit, rules, export, and the functions' lint, build and tests)
gates every push and PR. `deploy.yml` runs only by hand: it reuses the build with `upload-pages:
true` and publishes `web/out` to GitHub Pages. `automerge.yml` squash-merges Dependabot PRs once the
build passes (bun in `web/`, npm in `functions/`, actions; monthly). The site is served at
`volley.hafa.cc` (`web/static/CNAME`), at the root, so no `VITE_BASE_PATH`. Rules and indexes are
deployed by hand (`firebase deploy --only firestore`), before the site whenever both change: the
rules accept the previous client's writes, not the other way around, and so is the function (`firebase deploy
--only functions`).
