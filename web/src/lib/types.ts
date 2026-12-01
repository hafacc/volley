import type { Timestamp } from "firebase/firestore";

/** Where a chat is in its life: waiting for a joiner, under way, or being deleted. */
export type ChatStatus = "OPEN" | "JOINED" | "ENDED";

/** The settings a chat carries; 0 means off for each. */
export interface TimeSettings {
  /** Seconds after sending that a message stays in history. */
  lookBackSeconds: number;
  /** Seconds a message stays visible once the recipient first opens it. */
  viewSeconds: number;
  /** How many of the latest messages are kept. */
  maxVolleys: number;
}

/** A pending change of a chat's time settings. */
export interface Proposal extends TimeSettings {
  /** Who proposed it. */
  byUid: string;
  /** When it was proposed. */
  at: Timestamp | null;
}

/** What the chat keeps about a message its recipient has not opened. */
export interface Unseen {
  /** The message's place in the chat. */
  seq: number;
  /** Who sent it. */
  senderUid: string;
  /** When the server received it. */
  sentAt: Timestamp | null;
  /** Its look-back, copied at send; 0 means off. */
  lookBackSeconds: number;
  /** The chat's `lastSeq` at which it falls past the count limit. */
  dropsAtSeq: number;
}

/** The latest first open of a message, as the chat records it. */
export interface Seen {
  /** The message's id. */
  messageId: string;
  /** When the server received it. */
  sentAt: Timestamp;
  /** When its recipient first opened it. */
  openedAt: Timestamp;
  /** Its look-back, copied at send; 0 means off. */
  lookBackSeconds: number;
  /** Its time to view, copied at send; 0 means off. */
  viewSeconds: number;
}

/** A chat document, as `chats/{chatId}` stores it. */
export interface Chat extends TimeSettings {
  /** The document id, which is also the share link's secret. */
  id: string;
  /** Who made the link. */
  creatorUid: string;
  /** Who joined through it, once someone has. */
  joinerUid: string | null;
  /** The creator, then the joiner. */
  members: string[];
  /** Where the chat is in its life. */
  status: ChatStatus;
  /** Who sent the latest message; they can't send again until the other replies. */
  lastSenderUid: string | null;
  /** The latest message's id. */
  lastMessageId: string | null;
  /** When the latest message was sent. */
  lastSentAt: Timestamp | null;
  /** How many messages have ever been sent; the latest one's `seq`. */
  lastSeq: number;
  /** Messages their recipient has not opened yet, by message id; missed ones stay. */
  unseen: Record<string, Unseen>;
  /** The message opened most recently, with the times that decide its expiry. */
  seen: Seen | null;
  /** A pending settings change, which pauses sending. */
  proposal: Proposal | null;
  /** When either member last proposed; the rules allow one a minute. Absent on older chats. */
  lastProposalAt?: Timestamp | null;
  /** The name the invite shows as its sender while OPEN; blank for none. Gone once joined. */
  inviterName?: string;
  /** When the link was made. */
  createdAt: Timestamp | null;
  /** When someone joined. */
  joinedAt: Timestamp | null;
}

/** A message, as `chats/{chatId}/messages/{messageId}` stores it. */
export interface Message extends TimeSettings {
  /** The document id. */
  id: string;
  /** Who sent it. */
  senderUid: string;
  /** What it says. */
  text: string;
  /** When the server received it. */
  sentAt: Timestamp;
  /** When it stops being readable. */
  expiresAt: Timestamp;
  /** When the recipient first opened it. */
  openedAt: Timestamp | null;
  /** Its place in the chat, counting from 1. */
  seq: number;
  /** The chat's `lastSeq` at which it falls past the count limit. */
  dropsAtSeq: number;
  /** Whether this copy holds writes the server has not confirmed yet. */
  pending: boolean;
}

/** One member's private name for a chat, as `users/{uid}/chats/{chatId}` stores it. */
export interface ChatTitle {
  /** The chat's id. */
  id: string;
  /** The name only this member sees. */
  title: string;
  /** When they named it. */
  createdAt: Timestamp | null;
}
