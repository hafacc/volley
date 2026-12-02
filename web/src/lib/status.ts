import { dueAt, FOREVER } from "./expiry";
import { roughCountdown } from "./settings";
import type { Chat, Unseen } from "./types";

/**
 * Whether this member may send right now: joined, no proposal pending, and
 * their turn; or the creator writing the first message of an open invite.
 */
export function canSend(chat: Chat, uid: string): boolean {
  if (chat.status === "OPEN") {
    return chat.creatorUid === uid && chat.lastSeq === 0;
  } else {
    return (
      chat.status === "JOINED" &&
      chat.proposal === null &&
      chat.lastSenderUid !== uid
    );
  }
}

/** Whose move it is for this member: theirs to send, the other's, paused by a proposal, or nobody's. */
export function turnSide(
  chat: Chat,
  uid: string,
): "mine" | "theirs" | "held" | "none" {
  if (chat.status !== "JOINED") {
    return "none";
  } else if (chat.proposal !== null) {
    return "held";
  } else if (chat.lastSenderUid === uid) {
    return "theirs";
  } else {
    return "mine";
  }
}

/** An unseen record together with its message's id. */
export interface UnseenEntry extends Unseen {
  /** The message's id. */
  id: string;
}

/** When an unseen message leaves history by its look-back, or null for never. */
function lookBackEndMillis(entry: Unseen): number | null {
  if (entry.lookBackSeconds === 0 || entry.sentAt === null) {
    return null;
  } else {
    return entry.sentAt.toMillis() + entry.lookBackSeconds * 1000;
  }
}

/** Whether an unseen message is gone without its recipient having opened it. */
export function isMissed(
  entry: Unseen,
  lastSeq: number,
  nowMillis: number,
): boolean {
  const endMillis = lookBackEndMillis(entry);
  return (
    entry.dropsAtSeq <= lastSeq ||
    (endMillis !== null && endMillis <= nowMillis)
  );
}

/** The chat's messages that expired before their recipient opened them, oldest first. */
export function missedMessages(chat: Chat, nowMillis: number): UnseenEntry[] {
  return Object.entries(chat.unseen ?? {})
    .map(([id, entry]) => ({ id, ...entry }))
    .filter((entry) => isMissed(entry, chat.lastSeq, nowMillis))
    .sort((first, second) => first.seq - second.seq);
}

/** Their messages this member hasn't opened yet and still can. */
function waitingFor(chat: Chat, uid: string, nowMillis: number): UnseenEntry[] {
  return Object.entries(chat.unseen ?? {})
    .map(([id, entry]) => ({ id, ...entry }))
    .filter(
      (entry) =>
        entry.senderUid !== uid && !isMissed(entry, chat.lastSeq, nowMillis),
    );
}

/** Whether the other member's latest message is waiting for this member to open it. */
export function isUnread(chat: Chat, uid: string, nowMillis: number): boolean {
  return waitingFor(chat, uid, nowMillis).length > 0;
}

/**
 * When the other member's latest message disappears for this member, or null
 * when it never does by time (or there is none). Unread, that is its
 * look-back; opened, the earlier of its look-back and its time to view. The
 * count limit moves only when this member sends, so it never counts.
 */
export function disappearsAtMillis(
  chat: Chat,
  uid: string,
  nowMillis: number,
): number | null {
  const waiting = waitingFor(chat, uid, nowMillis)
    .map(lookBackEndMillis)
    .filter((endMillis) => endMillis !== null);
  if (waiting.length > 0) {
    return Math.min(...waiting);
  } else if (
    chat.seen &&
    chat.seen.messageId === chat.lastMessageId &&
    chat.lastSenderUid !== uid
  ) {
    const due = dueAt(chat.seen);
    return due.isEqual(FOREVER) || due.toMillis() <= nowMillis
      ? null
      : due.toMillis();
  } else {
    return null;
  }
}

/** The latest missed message, if nothing has been sent since. */
function latestMissed(chat: Chat, nowMillis: number): UnseenEntry | null {
  const missed = missedMessages(chat, nowMillis).at(-1);
  return missed !== undefined && missed.seq === chat.lastSeq ? missed : null;
}

/**
 * Which group a chat sorts in, first to last: your turn (a settings change to
 * answer counts), their turn (your own change counts), an invite nobody has
 * opened, then ended.
 */
export function listGroup(
  chat: Chat,
  uid: string,
): "yours" | "theirs" | "invite" | "ended" {
  if (chat.status === "OPEN") {
    return "invite";
  } else if (chat.status === "ENDED") {
    return "ended";
  } else if (chat.proposal !== null) {
    return chat.proposal.byUid === uid ? "theirs" : "yours";
  } else if (chat.lastSenderUid === uid) {
    return "theirs";
  } else {
    return "yours";
  }
}

/** One line on where a chat stands for this member, as the chat list shows it. */
export function statusLine(chat: Chat, uid: string, nowMillis: number): string {
  if (chat.status === "OPEN") {
    if (chat.lastSeq === 0) {
      return "Invite sent, not opened yet";
    } else if (missedMessages(chat, nowMillis).length > 0) {
      return "Invite sent, not opened yet · Your message expired";
    } else {
      return "Invite sent with your message, not opened yet";
    }
  } else if (chat.status === "ENDED") {
    return "Ended";
  } else {
    const parts = [
      chat.proposal !== null
        ? chat.proposal.byUid === uid
          ? "Waiting on your settings change"
          : "They want to change the settings"
        : chat.lastSenderUid === uid
          ? "Waiting for their reply"
          : "Your turn",
    ];
    const missed = latestMissed(chat, nowMillis);
    if (missed !== null) {
      parts.push(
        missed.senderUid === uid
          ? "They missed your message"
          : "Missed a message",
      );
    }
    if (listGroup(chat, uid) === "yours") {
      if (isUnread(chat, uid, nowMillis)) parts.push("Unread");
      const endMillis = disappearsAtMillis(chat, uid, nowMillis);
      if (endMillis !== null) {
        parts.push(`gone in ${roughCountdown((endMillis - nowMillis) / 1000)}`);
      }
    }
    return parts.join(" · ");
  }
}

const GROUP_ORDER = ["yours", "theirs", "invite", "ended"] as const;

/** When this member last did something the other is waiting on: sent, or proposed. */
function myLatestMillis(chat: Chat, uid: string): number {
  return Math.max(
    chat.lastSenderUid === uid ? (chat.lastSentAt?.toMillis() ?? 0) : 0,
    chat.proposal?.byUid === uid ? (chat.proposal.at?.toMillis() ?? 0) : 0,
  );
}

/** When the latest message was sent, or the chat began if none was. */
function newestMillis(chat: Chat): number {
  return (
    chat.lastSentAt?.toMillis() ??
    chat.joinedAt?.toMillis() ??
    chat.createdAt?.toMillis() ??
    0
  );
}

/**
 * Order two chats for the list. Your turn first: unread before read, each
 * soonest to disappear first, then those with nothing disappearing, newest
 * message first. Then their turn, the one you last sent to first, then
 * invites nobody has opened, newest first, then ended chats.
 */
export function compareChats(
  first: Chat,
  second: Chat,
  uid: string,
  nowMillis: number,
): number {
  const firstGroup = listGroup(first, uid);
  const groupGap =
    GROUP_ORDER.indexOf(firstGroup) -
    GROUP_ORDER.indexOf(listGroup(second, uid));
  if (groupGap !== 0) {
    return groupGap;
  } else if (firstGroup === "yours") {
    const unreadGap =
      Number(isUnread(second, uid, nowMillis)) -
      Number(isUnread(first, uid, nowMillis));
    const firstEnd = disappearsAtMillis(first, uid, nowMillis) ?? Infinity;
    const secondEnd = disappearsAtMillis(second, uid, nowMillis) ?? Infinity;
    if (unreadGap !== 0) {
      return unreadGap;
    } else if (firstEnd !== secondEnd) {
      return firstEnd < secondEnd ? -1 : 1;
    } else {
      return newestMillis(second) - newestMillis(first);
    }
  } else if (firstGroup === "theirs") {
    return myLatestMillis(second, uid) - myLatestMillis(first, uid);
  } else if (firstGroup === "invite") {
    return (
      (second.createdAt?.toMillis() ?? 0) - (first.createdAt?.toMillis() ?? 0)
    );
  } else {
    return newestMillis(second) - newestMillis(first);
  }
}
