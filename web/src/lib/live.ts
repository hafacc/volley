import {
  collection,
  type FirestoreError,
  getDocFromServer,
  onSnapshot,
  query,
  type Unsubscribe,
  where,
} from "firebase/firestore";
import { db, errorCode } from "./firebase";
import type { Chat, ChatTitle, Message } from "./types";
import {
  chatFrom,
  chatRef,
  liveMessages,
  messageFrom,
  QUERY_LEADS_MILLIS,
} from "./writes";

/** What a chat link resolves to for the signed-in user. */
export type ChatState =
  | { kind: "loading" }
  | { kind: "ready"; chat: Chat }
  | { kind: "missing" }
  | { kind: "taken" }
  | { kind: "error" };

/**
 * Follow one chat. A refused read means someone else holds the link's other
 * seat, which is the only reason the rules refuse a signed-in reader. Gone or
 * ended is reported only once the server confirms it.
 */
export function watchChat(
  chatId: string,
  handle: (state: ChatState) => void,
): Unsubscribe {
  return onSnapshot(
    chatRef(db(), chatId),
    (snapshot) => {
      // An ended chat is a bare tombstone, which reads the same as gone. Only
      // the server can say so: offline, the local cache may just not have
      // the chat yet, and "gone" deletes this member's title.
      const chat = chatFrom(snapshot);
      if (chat !== null && chat.status !== "ENDED") {
        handle({ kind: "ready", chat });
      } else if (!snapshot.metadata.fromCache) {
        handle({ kind: "missing" });
      }
    },
    (error) => {
      if (errorCode(error) === "permission-denied") {
        handle({ kind: "taken" });
      } else {
        console.error("watch chat", error);
        handle({ kind: "error" });
      }
    },
  );
}

/** How long to wait before listening again after each failure in a row. */
const RETRY_DELAYS_MILLIS = [1_000, 5_000, 30_000];

/**
 * Keep a listener alive: a Firestore listener that errors never fires again,
 * so this attaches a new one after a pause, longer for each failure in a
 * row. A refused read is final.
 */
function resubscribing(
  label: string,
  subscribe: (
    succeed: () => void,
    fail: (error: FirestoreError) => void,
  ) => Unsubscribe,
): Unsubscribe {
  let stop: Unsubscribe = () => {};
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let stopped = false;
  const attach = (): void => {
    stop = subscribe(
      () => {
        failures = 0;
      },
      (error) => {
        console.error(label, error);
        if (stopped || errorCode(error) === "permission-denied") return;
        const delay =
          RETRY_DELAYS_MILLIS[
            Math.min(failures, RETRY_DELAYS_MILLIS.length - 1)
          ];
        failures += 1;
        retry = setTimeout(attach, delay);
      },
    );
  };
  attach();
  return () => {
    stopped = true;
    clearTimeout(retry);
    stop();
  };
}

/** Follow every chat the user is a member of. */
export function watchMyChats(
  uid: string,
  handle: (chats: Chat[]) => void,
): Unsubscribe {
  return resubscribing("watch my chats", (succeed, fail) =>
    onSnapshot(
      query(collection(db(), "chats"), where("members", "array-contains", uid)),
      (snapshot) => {
        succeed();
        handle(
          snapshot.docs.flatMap((entry) => {
            const chat = chatFrom(entry);
            return chat === null ? [] : [chat];
          }),
        );
      },
      fail,
    ),
  );
}

/** Follow the user's private titles, which is their chat list. */
export function watchMyTitles(
  uid: string,
  handle: (titles: ChatTitle[], fromServer: boolean) => void,
): Unsubscribe {
  return resubscribing("watch my titles", (succeed, fail) =>
    onSnapshot(
      collection(db(), "users", uid, "chats"),
      (snapshot) => {
        succeed();
        handle(
          snapshot.docs.map((entry) => {
            const data = entry.data({ serverTimestamps: "estimate" });
            return {
              id: entry.id,
              title: String(data.title ?? ""),
              createdAt: data.createdAt ?? null,
            };
          }),
          !snapshot.metadata.fromCache,
        );
      },
      fail,
    ),
  );
}

/** Whether a chat is gone or ended, asked of the server (offline, it throws). */
export async function chatOver(chatId: string): Promise<boolean> {
  const chat = chatFrom(await getDocFromServer(chatRef(db(), chatId)));
  return chat === null || chat.status === "ENDED";
}

/**
 * Follow a chat's readable messages, sorted oldest first. A refusal steps the
 * query's floor further past the device clock, for a clock running slow; see
 * `QUERY_LEADS_MILLIS`. A refusal after the server has answered starts over
 * from the first step with a fresh floor.
 */
export function watchMessages(
  chatId: string,
  lastSeq: number,
  handle: (messages: Message[], fromServer: boolean) => void,
  fail: () => void,
): Unsubscribe {
  let stop: Unsubscribe = () => {};
  let stopped = false;
  const attach = (attempt: number): void => {
    // Once the server has answered, a refusal means the floor has fallen
    // behind (a reconnect listens again with it), not a slow clock.
    let answered = false;
    stop = onSnapshot(
      liveMessages(db(), chatId, lastSeq, QUERY_LEADS_MILLIS[attempt]),
      { includeMetadataChanges: true },
      (snapshot) => {
        const messages = snapshot.docs.map(messageFrom);
        messages.sort(
          (left, right) => left.sentAt.toMillis() - right.sentAt.toMillis(),
        );
        if (!snapshot.metadata.fromCache) answered = true;
        handle(messages, !snapshot.metadata.fromCache);
      },
      (error) => {
        if (stopped) {
          return;
        } else if (errorCode(error) === "permission-denied" && answered) {
          attach(0);
        } else if (
          errorCode(error) === "permission-denied" &&
          attempt + 1 < QUERY_LEADS_MILLIS.length
        ) {
          attach(attempt + 1);
        } else {
          console.error("watch messages", error);
          fail();
        }
      },
    );
  };
  attach(0);
  return () => {
    stopped = true;
    stop();
  };
}
