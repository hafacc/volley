import { beforeEach, describe as bunDescribe, expect, it } from "bun:test";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import {
  cleanUpEnded,
  MISSED_KEPT_MILLIS,
  pruneUnseen,
  type TidyFields,
} from "../src/tidy.ts";

// Run through the Firestore emulator with `npm test`; skipped without it.
const emulated = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const describe = emulated ? bunDescribe : bunDescribe.skip;

const PROJECT = "demo-volley-functions";
const CHAT = "chat0123456789abcdefgh";

describe("tidying a chat", () => {
  const database = emulated
    ? getFirestore(getApps()[0] ?? initializeApp({ projectId: PROJECT }))
    : (undefined as never);

  beforeEach(async () => {
    await fetch(
      `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
      { method: "DELETE" },
    );
  });

  it("deletes an ended chat's messages and both titles, once", async () => {
    await database.doc(`chats/${CHAT}`).set({ status: "ENDED" });
    for (const id of ["m1", "m2", "m3"]) {
      await database.doc(`chats/${CHAT}/messages/${id}`).set({ text: id });
    }
    await database.doc(`users/alice/chats/${CHAT}`).set({ title: "Bob" });
    await database.doc(`users/bob/chats/${CHAT}`).set({ title: "Alice" });
    await database.doc("users/carol/chats/other").set({ title: "Other" });
    const before: TidyFields = { status: "JOINED", members: ["alice", "bob"] };
    const after: TidyFields = { status: "ENDED" };

    expect(await cleanUpEnded(database, CHAT, before, after)).toBe(true);
    const left = await database.collection(`chats/${CHAT}/messages`).get();
    expect(left.size).toBe(0);
    expect((await database.doc(`users/alice/chats/${CHAT}`).get()).exists).toBe(
      false,
    );
    expect((await database.doc(`users/bob/chats/${CHAT}`).get()).exists).toBe(
      false,
    );
    expect((await database.doc("users/carol/chats/other").get()).exists).toBe(
      true,
    );
    expect((await database.doc(`chats/${CHAT}`).get()).get("status")).toBe(
      "ENDED",
    );

    expect(await cleanUpEnded(database, CHAT, after, after)).toBe(false);
    expect(
      await cleanUpEnded(database, CHAT, before, { ...before, lastSeq: 1 }),
    ).toBe(false);
  });

  it("prunes only unseen records missed long ago", async () => {
    const now = Date.now();
    const at = (millis: number) => Timestamp.fromMillis(millis);
    const unseen = {
      oldMissed: {
        sentAt: at(now - MISSED_KEPT_MILLIS - 1),
        lookBackSeconds: 3600,
      },
      oldDropped: {
        sentAt: at(now - MISSED_KEPT_MILLIS - 1),
        lookBackSeconds: 0,
        dropsAtSeq: 2,
      },
      recentMissed: {
        sentAt: at(now - 2 * 3600 * 1000),
        lookBackSeconds: 3600,
      },
      oldForever: {
        sentAt: at(now - MISSED_KEPT_MILLIS - 1),
        lookBackSeconds: 0,
        dropsAtSeq: Number.MAX_SAFE_INTEGER,
      },
    };
    const chat: TidyFields = { status: "JOINED", lastSeq: 5, unseen };
    await database.doc(`chats/${CHAT}`).set(chat);
    const pruned = await pruneUnseen(database, CHAT, chat, now);
    expect(pruned.sort()).toEqual(["oldDropped", "oldMissed"]);
    const left = (await database.doc(`chats/${CHAT}`).get()).get("unseen");
    expect(Object.keys(left).sort()).toEqual(["oldForever", "recentMissed"]);
    expect(
      await pruneUnseen(database, CHAT, { ...chat, unseen: left }, now),
    ).toEqual([]);
  });
});
