import {
  FieldValue,
  type Firestore,
  Timestamp,
} from "firebase-admin/firestore";

/** The parts of a chat document tidying reads. */
export interface TidyFields {
  /** The creator, then the joiner; absent from an ended chat's tombstone. */
  members?: string[];
  /** Where the chat is in its life. */
  status?: string;
  /** How many messages have ever been sent. */
  lastSeq?: number;
  /** Sent messages not yet opened, by message id. */
  unseen?: Record<
    string,
    { sentAt?: Timestamp; lookBackSeconds?: number; dropsAtSeq?: number }
  >;
}

/**
 * How long a missed message's unseen record outlives its sending. Look-back is
 * at most a week, so a record is pruned at least a week after it went missed,
 * leaving the "expired before they saw it" note that long.
 */
export const MISSED_KEPT_MILLIS = 14 * 24 * 60 * 60 * 1000;

/**
 * Finish an ending: once a chat turns into its ENDED tombstone, delete all of
 * its messages and every member's private title. Returns whether it did.
 */
export async function cleanUpEnded(
  database: Firestore,
  chatId: string,
  before: TidyFields,
  after: TidyFields,
): Promise<boolean> {
  if (before.status === "ENDED" || after.status !== "ENDED") {
    return false;
  } else {
    const chat = database.collection("chats").doc(chatId);
    await database.recursiveDelete(chat.collection("messages"));
    await Promise.all(
      (before.members ?? []).map((uid) =>
        database.doc(`users/${uid}/chats/${chatId}`).delete(),
      ),
    );
    return true;
  }
}

/** The unseen records of a chat that are missed and older than `MISSED_KEPT_MILLIS`. */
export function staleUnseen(chat: TidyFields, nowMillis: number): string[] {
  const lastSeq = chat.lastSeq ?? 0;
  return Object.entries(chat.unseen ?? {}).flatMap(([messageId, entry]) => {
    const sentMillis = entry.sentAt?.toMillis() ?? nowMillis;
    const lookBack = entry.lookBackSeconds ?? 0;
    const expired = lookBack > 0 && sentMillis + lookBack * 1000 <= nowMillis;
    const dropped = (entry.dropsAtSeq ?? Number.MAX_SAFE_INTEGER) <= lastSeq;
    return (expired || dropped) && nowMillis - sentMillis >= MISSED_KEPT_MILLIS
      ? [messageId]
      : [];
  });
}

/**
 * Keep a chat document from growing without end: delete unseen records of
 * messages missed long ago. Returns the ids pruned.
 */
export async function pruneUnseen(
  database: Firestore,
  chatId: string,
  after: TidyFields,
  nowMillis: number = Date.now(),
): Promise<string[]> {
  const stale = after.status === "JOINED" ? staleUnseen(after, nowMillis) : [];
  if (stale.length > 0) {
    await database
      .collection("chats")
      .doc(chatId)
      .update(
        Object.fromEntries(
          stale.map((messageId) => [
            `unseen.${messageId}`,
            FieldValue.delete(),
          ]),
        ),
      );
  }
  return stale;
}
