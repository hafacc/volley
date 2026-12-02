import { beforeEach, describe as bunDescribe, expect, it } from "bun:test";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import {
  type ChatFields,
  notifyChange,
  type PushPayload,
  type Sender,
} from "../src/notify.ts";

// Run through the Firestore emulator with `npm test`; skipped without it.
const emulated = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const describe = emulated ? bunDescribe : bunDescribe.skip;

const PROJECT = "demo-volley-functions";
const CHAT = "chat0123456789abcdefgh";

/** A sender that records each push and rejects one token for good. */
function fakeSender(): Sender & {
  sent: { tokens: string[]; payload: PushPayload }[];
} {
  const sent: { tokens: string[]; payload: PushPayload }[] = [];
  return {
    sent,
    async send(tokens, payload) {
      sent.push({ tokens, payload });
      return tokens.filter((token) => token.startsWith("dead"));
    },
  };
}

const joined: ChatFields = {
  members: ["alice", "bob"],
  status: "JOINED",
  lastSenderUid: null,
  lastSeq: 0,
  proposal: null,
};

describe("notifyChange", () => {
  const database = emulated
    ? getFirestore(getApps()[0] ?? initializeApp({ projectId: PROJECT }))
    : (undefined as never);

  beforeEach(async () => {
    await fetch(
      `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
      { method: "DELETE" },
    );
    await database
      .doc(`users/bob/chats/${CHAT}`)
      .set({ title: "Alice, book club" });
    await database
      .doc(`users/alice/chats/${CHAT}`)
      .set({ title: "Bob from work" });
    await database
      .doc("users/bob/devices/phone-token")
      .set({ token: "phone-token" });
    await database
      .doc("users/bob/devices/dead-token")
      .set({ token: "dead-token" });
    await database
      .doc("users/alice/devices/alice-token")
      .set({ token: "alice-token" });
  });

  it("tells the other member it's their turn, by their own name for the chat", async () => {
    const sender = fakeSender();
    const sent = {
      ...joined,
      lastSenderUid: "alice",
      lastSeq: 1,
      text: "a secret",
    } as ChatFields;
    const payload = await notifyChange(database, sender, CHAT, joined, sent);
    expect(payload).toEqual({
      chatId: CHAT,
      title: "Alice, book club",
      body: "Your turn",
    });
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]?.tokens.sort()).toEqual([
      "dead-token",
      "phone-token",
    ]);
    expect(JSON.stringify(sender.sent)).not.toContain("secret");
    expect(JSON.stringify(sender.sent)).not.toContain("alice-token");
  });

  it("tells the other member about a settings change to answer", async () => {
    const sender = fakeSender();
    const proposed = { ...joined, proposal: { byUid: "bob" } };
    await notifyChange(database, sender, CHAT, joined, proposed);
    expect(sender.sent).toEqual([
      {
        tokens: ["alice-token"],
        payload: {
          chatId: CHAT,
          title: "Bob from work",
          body: "Wants to change the settings",
        },
      },
    ]);
  });

  it("pushes a counter to the first proposer, and nothing for a revision", async () => {
    const sender = fakeSender();
    const asked = { ...joined, proposal: { byUid: "bob" } };
    const revised = { ...joined, proposal: { byUid: "bob" } };
    const countered = { ...joined, proposal: { byUid: "alice" } };
    await notifyChange(database, sender, CHAT, asked, revised);
    expect(sender.sent).toEqual([]);
    await notifyChange(database, sender, CHAT, asked, countered);
    sender.sent[0]?.tokens.sort();
    expect(sender.sent).toEqual([
      {
        tokens: ["dead-token", "phone-token"],
        payload: {
          chatId: CHAT,
          title: "Alice, book club",
          body: "Suggested different settings",
        },
      },
    ]);
  });

  it("deletes tokens FCM reports as dead", async () => {
    const sent = { ...joined, lastSenderUid: "alice", lastSeq: 1 };
    await notifyChange(database, fakeSender(), CHAT, joined, sent);
    const devices = await database.collection("users/bob/devices").get();
    expect(devices.docs.map((device) => device.id)).toEqual(["phone-token"]);
  });

  it("sends nothing for an ended chat, a declined proposal, or an update that is neither", async () => {
    const sender = fakeSender();
    const ended = {
      ...joined,
      status: "ENDED",
      lastSenderUid: "alice",
      lastSeq: 1,
    };
    const pending = { ...joined, proposal: { byUid: "bob" } };
    await notifyChange(database, sender, CHAT, joined, ended);
    await notifyChange(database, sender, CHAT, pending, joined);
    await notifyChange(database, sender, CHAT, joined, { ...joined });
    expect(sender.sent).toEqual([]);
  });

  it("sends nothing to a member with no devices", async () => {
    await database.doc("users/alice/devices/alice-token").delete();
    const sender = fakeSender();
    const proposed = { ...joined, proposal: { byUid: "bob" } };
    expect(
      await notifyChange(database, sender, CHAT, joined, proposed),
    ).toBeNull();
    expect(sender.sent).toEqual([]);
  });

  it("pushes a settings change to a member at most once a minute per chat", async () => {
    const sender = fakeSender();
    const proposed = { ...joined, proposal: { byUid: "bob" } };
    const start = 1_800_000_000_000;
    await notifyChange(database, sender, CHAT, joined, proposed, start);
    await notifyChange(
      database,
      sender,
      CHAT,
      joined,
      proposed,
      start + 30_000,
    );
    expect(sender.sent).toHaveLength(1);
    await notifyChange(
      database,
      sender,
      CHAT,
      joined,
      proposed,
      start + 61_000,
    );
    expect(sender.sent).toHaveLength(2);
    // A turn is never held back.
    const sent = { ...joined, lastSenderUid: "bob", lastSeq: 1 };
    await notifyChange(database, sender, CHAT, joined, sent, start + 62_000);
    expect(sender.sent).toHaveLength(3);
  });

  it("never holds back a counter, however soon it follows another push", async () => {
    const sender = fakeSender();
    const start = 1_800_000_000_000;
    const aliceAsks = { ...joined, proposal: { byUid: "alice" } };
    const bobCounters = { ...joined, proposal: { byUid: "bob" } };
    await notifyChange(database, sender, CHAT, joined, aliceAsks, start);
    await notifyChange(
      database,
      sender,
      CHAT,
      aliceAsks,
      bobCounters,
      start + 10_000,
    );
    await notifyChange(
      database,
      sender,
      CHAT,
      bobCounters,
      aliceAsks,
      start + 20_000,
    );
    expect(sender.sent.map((push) => push.payload.body)).toEqual([
      "Wants to change the settings",
      "Suggested different settings",
      "Suggested different settings",
    ]);
    expect(sender.sent.map((push) => push.payload.title)).toEqual([
      "Alice, book club",
      "Bob from work",
      "Alice, book club",
    ]);
  });

  it("sends in multicasts of 500 and carries on past one that fails", async () => {
    const batch = database.batch();
    for (let index = 0; index < 1100; index++) {
      batch.set(database.doc(`users/alice/devices/token-${index}`), {
        token: `token-${index}`,
      });
    }
    await batch.commit();
    const sizes: number[] = [];
    const sender: Sender = {
      async send(tokens) {
        sizes.push(tokens.length);
        if (sizes.length === 1) throw new Error("FCM unavailable");
        return [];
      },
    };
    const sent = { ...joined, lastSenderUid: "bob", lastSeq: 1 };
    expect(
      await notifyChange(database, sender, CHAT, joined, sent),
    ).not.toBeNull();
    expect(sizes).toEqual([500, 500, 101]);
  });
});
