import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { setGlobalOptions } from "firebase-functions/v2";
import { onDocumentUpdated } from "firebase-functions/v2/firestore";
import { type ChatFields, notifyChange, type Sender } from "./notify.js";
import { cleanUpEnded, pruneUnseen, type TidyFields } from "./tidy.js";

// Firestore triggers have to run where the database is; us-central1 matches a
// database in the nam5 (United States) multi-region, which the README picks.
setGlobalOptions({ region: "us-central1", maxInstances: 10 });

initializeApp();

// FCM rejects these for a token that will never work again. The payload is
// fixed and valid, so an invalid argument is the token too.
const DEAD_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
]);

const fcm: Sender = {
  async send(tokens, payload) {
    const response = await getMessaging().sendEachForMulticast({
      tokens,
      // Data only: the service worker builds the notification itself, so every
      // push shows one and none carries anything but the title and a status.
      data: { ...payload },
      webpush: { headers: { Urgency: "high", TTL: "86400" } },
    });
    return response.responses.flatMap((result, index) =>
      !result.success && DEAD_TOKEN_CODES.has(result.error?.code ?? "")
        ? [tokens[index] ?? ""]
        : [],
    );
  },
};

/** Push to the member a chat now waits on: their turn, or a settings change to answer. */
export const notifyTurn = onDocumentUpdated("chats/{chatId}", async (event) => {
  const before = event.data?.before.data() as ChatFields | undefined;
  const after = event.data?.after.data() as ChatFields | undefined;
  if (before && after) {
    await notifyChange(getFirestore(), fcm, event.params.chatId, before, after);
  }
});

/**
 * Tidy a chat after a change: finish an ending (delete its messages and both
 * titles once it becomes a tombstone), and prune long-missed unseen records.
 * Every step is safe to repeat, so a failed run is retried.
 */
export const tidyChat = onDocumentUpdated(
  { document: "chats/{chatId}", retry: true },
  async (event) => {
  const before = event.data?.before.data() as TidyFields | undefined;
  const after = event.data?.after.data() as TidyFields | undefined;
  if (before && after) {
    const database = getFirestore();
    const ended = await cleanUpEnded(
      database,
      event.params.chatId,
      before,
      after,
    );
    if (!ended) await pruneUnseen(database, event.params.chatId, after);
  }
},
);
