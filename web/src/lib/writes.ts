import {
  collection,
  type DocumentData,
  type DocumentSnapshot,
  deleteDoc,
  deleteField,
  doc,
  type Firestore,
  getDoc,
  getDocFromServer,
  type Query,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { dueAt, openedExpiry, provisionalExpiry } from "./expiry";
import type { Chat, Message, Proposal, TimeSettings, Unseen } from "./types";

// Every write the app makes, taking the Firestore instance as an argument so
// the rules tests drive these exact shapes rather than copies of them.

/**
 * How far past the device clock a query's `expiresAt` floor starts. The rules
 * refuse a query that could return an expired message by the SERVER's clock,
 * so a device clock running slow needs a floor ahead of it; each refusal steps
 * to the next. Messages expiring sooner than the floor are left out, which
 * costs only their last moments.
 */
export const QUERY_LEADS_MILLIS: readonly number[] = [2_000, 60_000, 600_000];

/** A chat's document. */
export function chatRef(database: Firestore, chatId: string) {
  return doc(database, "chats", chatId);
}

/** A member's private title for a chat. */
export function titleRef(database: Firestore, uid: string, chatId: string) {
  return doc(database, "users", uid, "chats", chatId);
}

/** A message's document. */
export function messageRef(
  database: Firestore,
  chatId: string,
  messageId: string,
) {
  return doc(database, "chats", chatId, "messages", messageId);
}

/** A fresh, unguessable chat id: Firestore's random 20-character auto id. */
export function newChatId(database: Firestore): string {
  return doc(collection(database, "chats")).id;
}

/** Read a chat snapshot into a `Chat`, or null when it doesn't exist. */
export function chatFrom(
  snapshot: DocumentSnapshot<DocumentData>,
): Chat | null {
  const data = snapshot.data({ serverTimestamps: "estimate" });
  if (data === undefined) {
    return null;
  } else {
    return { id: snapshot.id, ...data } as Chat;
  }
}

/** Read a message snapshot into a `Message`. */
export function messageFrom(snapshot: DocumentSnapshot<DocumentData>): Message {
  const data = snapshot.data({ serverTimestamps: "estimate" }) ?? {};
  return {
    id: snapshot.id,
    ...data,
    pending: snapshot.metadata.hasPendingWrites,
  } as Message;
}

/** A device's push token record under its owner. */
export function deviceRef(database: Firestore, uid: string, token: string) {
  return doc(database, "users", uid, "devices", token);
}

/** Record this device's push token, so the server can notify it. */
export function saveDevice(
  database: Firestore,
  uid: string,
  token: string,
): Promise<void> {
  return setDoc(deviceRef(database, uid, token), {
    token,
    createdAt: serverTimestamp(),
  });
}

/** Forget a device's push token, so the server stops notifying it. */
export function removeDevice(
  database: Firestore,
  uid: string,
  token: string,
): Promise<void> {
  return deleteDoc(deviceRef(database, uid, token));
}

/** The most characters the inviter's name on an invite may have. */
export const INVITER_NAME_MAX = 40;

/**
 * Make a share link's chat, with the creator's private title, in one batch.
 * `inviterName` is what the invite shows as its sender; blank shows none.
 */
export async function createChat(
  database: Firestore,
  uid: string,
  chatId: string,
  title: string,
  settings: TimeSettings,
  inviterName = "",
): Promise<void> {
  const batch = writeBatch(database);
  batch.set(chatRef(database, chatId), {
    creatorUid: uid,
    joinerUid: null,
    members: [uid],
    status: "OPEN",
    lookBackSeconds: settings.lookBackSeconds,
    viewSeconds: settings.viewSeconds,
    maxVolleys: settings.maxVolleys,
    lastSenderUid: null,
    lastMessageId: null,
    lastSentAt: null,
    lastSeq: 0,
    unseen: {},
    seen: null,
    proposal: null,
    lastProposalAt: null,
    createdAt: serverTimestamp(),
    joinedAt: null,
    inviterName: inviterName.trim(),
  });
  batch.set(titleRef(database, uid, chatId), {
    title,
    createdAt: serverTimestamp(),
  });
  await batch.commit();
}

/**
 * Take an open link's other seat, with the joiner's private title. The
 * inviter's name goes, and the settings shown are written back unchanged, so
 * the rules refuse the join if the creator changed them meanwhile.
 */
export async function joinChat(
  database: Firestore,
  uid: string,
  chat: Pick<Chat, "id" | "creatorUid"> & TimeSettings,
  title: string,
): Promise<void> {
  const batch = writeBatch(database);
  batch.update(chatRef(database, chat.id), {
    joinerUid: uid,
    members: [chat.creatorUid, uid],
    status: "JOINED",
    joinedAt: serverTimestamp(),
    inviterName: deleteField(),
    lookBackSeconds: chat.lookBackSeconds,
    viewSeconds: chat.viewSeconds,
    maxVolleys: chat.maxVolleys,
  });
  batch.set(titleRef(database, uid, chat.id), {
    title,
    createdAt: serverTimestamp(),
  });
  await batch.commit();
}

/** Change an unjoined invite's settings and the name it shows, at once. */
export function editInvite(
  database: Firestore,
  chatId: string,
  settings: TimeSettings,
  inviterName: string,
): Promise<void> {
  return updateDoc(chatRef(database, chatId), {
    lookBackSeconds: settings.lookBackSeconds,
    viewSeconds: settings.viewSeconds,
    maxVolleys: settings.maxVolleys,
    inviterName: inviterName.trim(),
  });
}

/**
 * Read an open invite's first message, which the rules let anyone holding
 * the link see; null when there is none or it can no longer be read.
 */
export async function inviteMessage(
  database: Firestore,
  chat: Pick<Chat, "id" | "lastMessageId">,
): Promise<Message | null> {
  if (chat.lastMessageId === null) {
    return null;
  } else {
    const snapshot = await getDoc(
      messageRef(database, chat.id, chat.lastMessageId),
    );
    return snapshot.exists() ? messageFrom(snapshot) : null;
  }
}

/** Withdraw a link nobody has joined yet; it ends the same way a chat does. */
export function cancelChat(
  database: Firestore,
  uid: string,
  chatId: string,
): Promise<void> {
  return endChat(database, uid, chatId);
}

/**
 * The `dropsAtSeq` of a message no count limit drops: the largest integer a
 * JavaScript client writes exactly. The rules' `neverDrops()` is the same.
 */
export const NEVER_DROPS = Number.MAX_SAFE_INTEGER;

/** The ids of the messages a send numbered `seq` pushes past their count limit. */
export function droppedBy(
  messages: readonly Pick<Message, "id" | "dropsAtSeq">[],
  seq: number,
): string[] {
  return messages
    .filter((message) => message.dropsAtSeq <= seq)
    .map((message) => message.id);
}

/**
 * Send a message and pass the turn, in one batch: the rules require both
 * halves together. Messages the send pushes past their count limit
 * (`dropping`) are deleted in the same batch. Returns the new message's id.
 * A batch the SDK resends after a dropped connection is refused if the first
 * attempt landed, so a failure counts as sent when the server has the message.
 */
export async function sendMessage(
  database: Firestore,
  uid: string,
  chat: Pick<
    Chat,
    "id" | "lookBackSeconds" | "viewSeconds" | "maxVolleys" | "lastSeq"
  >,
  text: string,
  dropping: readonly string[] = [],
  nowMillis: number = Date.now(),
): Promise<string> {
  const message = doc(collection(database, "chats", chat.id, "messages"));
  const seq = chat.lastSeq + 1;
  const dropsAtSeq =
    chat.maxVolleys === 0 ? NEVER_DROPS : seq + chat.maxVolleys;
  const batch = writeBatch(database);
  batch.set(message, {
    senderUid: uid,
    text,
    sentAt: serverTimestamp(),
    expiresAt: provisionalExpiry(chat.lookBackSeconds, nowMillis),
    openedAt: null,
    lookBackSeconds: chat.lookBackSeconds,
    viewSeconds: chat.viewSeconds,
    maxVolleys: chat.maxVolleys,
    seq,
    dropsAtSeq,
  });
  batch.update(chatRef(database, chat.id), {
    lastSenderUid: uid,
    lastMessageId: message.id,
    lastSentAt: serverTimestamp(),
    lastSeq: seq,
    [`unseen.${message.id}`]: {
      seq,
      senderUid: uid,
      sentAt: serverTimestamp(),
      lookBackSeconds: chat.lookBackSeconds,
      dropsAtSeq,
    },
  });
  for (const dropped of dropping) {
    batch.delete(messageRef(database, chat.id, dropped));
  }
  try {
    await batch.commit();
  } catch (error) {
    const landed = await getDocFromServer(message).catch(() => null);
    if (landed?.get("senderUid") !== uid) throw error;
  }
  return message.id;
}

/** Propose new time settings, which pauses sending until answered. */
export function proposeSettings(
  database: Firestore,
  uid: string,
  chatId: string,
  settings: TimeSettings,
): Promise<void> {
  return updateDoc(chatRef(database, chatId), {
    proposal: {
      byUid: uid,
      lookBackSeconds: settings.lookBackSeconds,
      viewSeconds: settings.viewSeconds,
      maxVolleys: settings.maxVolleys,
      at: serverTimestamp(),
    },
    lastProposalAt: serverTimestamp(),
  });
}

/**
 * Replace a pending proposal with different settings: the proposer revising
 * their own, or the other member countering it, which then waits on the first.
 */
export function replaceProposal(
  database: Firestore,
  uid: string,
  chatId: string,
  settings: TimeSettings,
): Promise<void> {
  return updateDoc(chatRef(database, chatId), {
    proposal: {
      byUid: uid,
      lookBackSeconds: settings.lookBackSeconds,
      viewSeconds: settings.viewSeconds,
      maxVolleys: settings.maxVolleys,
      at: serverTimestamp(),
    },
  });
}

/** Accept the other member's proposal; it applies to messages sent from now on. */
export function acceptProposal(
  database: Firestore,
  chatId: string,
  proposal: Proposal,
): Promise<void> {
  return updateDoc(chatRef(database, chatId), {
    proposal: null,
    lookBackSeconds: proposal.lookBackSeconds,
    viewSeconds: proposal.viewSeconds,
    maxVolleys: proposal.maxVolleys,
  });
}

/** Decline a proposal, or withdraw your own; the settings stay as they were. */
export function clearProposal(
  database: Firestore,
  chatId: string,
): Promise<void> {
  return updateDoc(chatRef(database, chatId), { proposal: null });
}

/**
 * Stamp the recipient's first open with the server's time, and in the same
 * batch clear the message's unseen record and record it as the chat's `seen`.
 * With a time to view, the stamp also brings the expiry within it (see
 * `openedExpiry`), which settling then makes exact.
 */
export function markOpened(
  database: Firestore,
  chatId: string,
  message: Pick<Message, "id" | "sentAt" | "lookBackSeconds" | "viewSeconds">,
  nowMillis: number = Date.now(),
): Promise<void> {
  const batch = writeBatch(database);
  batch.update(
    messageRef(database, chatId, message.id),
    message.viewSeconds === 0
      ? { openedAt: serverTimestamp() }
      : {
          openedAt: serverTimestamp(),
          expiresAt: openedExpiry(message, nowMillis),
        },
  );
  batch.update(chatRef(database, chatId), {
    [`unseen.${message.id}`]: deleteField(),
    seen: {
      messageId: message.id,
      sentAt: message.sentAt,
      openedAt: serverTimestamp(),
      lookBackSeconds: message.lookBackSeconds,
      viewSeconds: message.viewSeconds,
    },
  });
  return batch.commit();
}

/** Whether a message's stored expiry differs from what its times make it. */
export function needsSettling(message: Message): boolean {
  return !message.pending && !message.expiresAt.isEqual(dueAt(message));
}

/** Set a message's expiry to exactly what its stored times make it. */
export function settleExpiry(
  database: Firestore,
  chatId: string,
  message: Message,
): Promise<void> {
  return updateDoc(messageRef(database, chatId, message.id), {
    expiresAt: dueAt(message),
  });
}

/**
 * Set an unopened message's expiry to the end of its look-back from its unseen
 * record, without reading the message: how a provisional expiry that passed
 * early (and so hid the message) is put right while it is still due.
 */
export function settleFromUnseen(
  database: Firestore,
  chatId: string,
  entry: Pick<Unseen, "lookBackSeconds"> & { id: string; sentAt: Timestamp },
): Promise<void> {
  return updateDoc(messageRef(database, chatId, entry.id), {
    expiresAt: dueAt({ ...entry, openedAt: null, viewSeconds: 0 }),
  });
}

/** Rename a member's private title for a chat. */
export function renameTitle(
  database: Firestore,
  uid: string,
  chatId: string,
  title: string,
): Promise<void> {
  return updateDoc(titleRef(database, uid, chatId), { title });
}

/** Delete one message; the rules allow it once it has expired or been dropped. */
export function deleteMessage(
  database: Firestore,
  chatId: string,
  messageId: string,
): Promise<void> {
  return deleteDoc(messageRef(database, chatId, messageId));
}

/**
 * The query for a chat's messages that are still readable: unexpired, and not
 * past their count limit at the chat's `lastSeq`. A `lastSeq` older than the
 * chat's real one is refused, so callers re-query as it moves.
 */
export function liveMessages(
  database: Firestore,
  chatId: string,
  lastSeq: number,
  leadMillis: number,
  nowMillis: number = Date.now(),
): Query<DocumentData> {
  return query(
    collection(database, "chats", chatId, "messages"),
    where("expiresAt", ">", Timestamp.fromMillis(nowMillis + leadMillis)),
    where("dropsAtSeq", ">", lastSeq),
  );
}

/**
 * End a chat for both members, or withdraw an unjoined link: the chat becomes
 * a bare `{ status, endedAt }` tombstone in one write, which nobody can read
 * messages through and whose id can't be made again, and this member's title
 * goes. The `cleanUpEnded` function deletes the messages and the other
 * member's title. Safe to repeat: an already-ended chat only loses the title.
 */
export async function endChat(
  database: Firestore,
  uid: string,
  chatId: string,
): Promise<void> {
  const current = chatFrom(await getDoc(chatRef(database, chatId)));
  const batch = writeBatch(database);
  if (current !== null && current.status !== "ENDED") {
    batch.set(chatRef(database, chatId), {
      status: "ENDED",
      endedAt: serverTimestamp(),
    });
  }
  batch.delete(titleRef(database, uid, chatId));
  await batch.commit();
}
