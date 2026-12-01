import {
  collection,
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

/** Follow every chat the user is a member of. */
export function watchMyChats(
  uid: string,
  handle: (chats: Chat[]) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db(), "chats"), where("members", "array-contains", uid)),
    (snapshot) => {
      handle(
        snapshot.docs.flatMap((entry) => {
          const chat = chatFrom(entry);
          return chat === null ? [] : [chat];
        }),
      );
    },
    (error) => console.error("watch my chats", error),
  );
}

/** Follow the user's private titles, which is their chat list. */
export function watchMyTitles(
  uid: string,
  handle: (titles: ChatTitle[], fromServer: boolean) => void,
): Unsubscribe {
  return onSnapshot(
    collection(db(), "users", uid, "chats"),
    (snapshot) => {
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
    (error) => console.error("watch my titles", error),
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
 * `QUERY_LEADS_MILLIS`.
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
    stop = onSnapshot(
      liveMessages(db(), chatId, lastSeq, QUERY_LEADS_MILLIS[attempt]),
      { includeMetadataChanges: true },
      (snapshot) => {
        const messages = snapshot.docs.map(messageFrom);
        messages.sort(
          (left, right) => left.sentAt.toMillis() - right.sentAt.toMillis(),
        );
        handle(messages, !snapshot.metadata.fromCache);
      },
      (error) => {
        if (stopped) {
          return;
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
