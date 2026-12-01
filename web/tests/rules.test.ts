import {
  afterAll,
  beforeAll,
  beforeEach,
  describe as bunDescribe,
  expect,
  it,
} from "bun:test";
import { readFileSync } from "node:fs";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  type Firestore,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  setLogLevel,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { dueAt, FOREVER } from "../src/lib/expiry";
import type { Message, TimeSettings } from "../src/lib/types";
import {
  acceptProposal,
  cancelChat,
  chatRef,
  clearProposal,
  createChat,
  deleteMessage,
  deviceRef,
  editInvite,
  endChat,
  joinChat,
  liveMessages,
  markOpened,
  messageFrom,
  messageRef,
  NEVER_DROPS,
  proposeSettings,
  removeDevice,
  renameTitle,
  replaceProposal,
  saveDevice,
  sendMessage,
  settleExpiry,
  settleFromUnseen,
  titleRef,
} from "../src/lib/writes";

// Run through the Firestore emulator with `bun rules`; without it the whole
// file is skipped, so a plain `bun test` passes.
const emulated = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const describe = emulated ? bunDescribe : bunDescribe.skip;

let testEnv: RulesTestEnvironment;

const ALICE = "alice";
const BOB = "bob";
const CAROL = "carol";
const CHAT = "chat0123456789abcdefgh";
const DAY: TimeSettings = {
  lookBackSeconds: 86400,
  viewSeconds: 0,
  maxVolleys: 0,
};

/** A phone-signed-in client, the only kind volley mints. */
function phoned(uid: string): Firestore {
  return testEnv
    .authenticatedContext(uid, {
      firebase: { identities: { phone: [`+1555${uid.length}000000`] } },
    } as never)
    .firestore() as unknown as Firestore;
}

/** A signed-in client with no phone, e.g. an anonymous or scripted account. */
function phoneless(uid: string): Firestore {
  return testEnv.authenticatedContext(uid).firestore() as unknown as Firestore;
}

function anon(): Firestore {
  return testEnv.unauthenticatedContext().firestore() as unknown as Firestore;
}

async function admin<T>(work: (database: Firestore) => Promise<T>): Promise<T> {
  let result: T | undefined;
  await testEnv.withSecurityRulesDisabled(async (context) => {
    result = await work(context.firestore() as unknown as Firestore);
  });
  return result as T;
}

async function joined(
  settings: TimeSettings = DAY,
  chatId: string = CHAT,
): Promise<void> {
  await createChat(phoned(ALICE), ALICE, chatId, "Bob from work", settings);
  await joinChat(
    phoned(BOB),
    BOB,
    { id: chatId, creatorUid: ALICE, ...settings },
    "Alice from work",
  );
}

async function chatNow(chatId: string = CHAT) {
  const snapshot = await admin((database) => getDoc(chatRef(database, chatId)));
  return snapshot.data();
}

async function messageNow(messageId: string): Promise<Message> {
  const snapshot = await admin((database) =>
    getDoc(messageRef(database, CHAT, messageId)),
  );
  return messageFrom(snapshot);
}

async function seedMessage(
  messageId: string,
  fields: Partial<Record<string, unknown>>,
): Promise<void> {
  await admin((database) =>
    setDoc(messageRef(database, CHAT, messageId), {
      senderUid: ALICE,
      text: "hi",
      sentAt: Timestamp.now(),
      expiresAt: FOREVER,
      openedAt: null,
      lookBackSeconds: 0,
      viewSeconds: 0,
      maxVolleys: 0,
      seq: 1,
      dropsAtSeq: NEVER_DROPS,
      ...fields,
    }),
  );
}

/** Move the chat's last proposal over a minute into the past. */
async function ageLastProposal(): Promise<void> {
  await admin((database) =>
    updateDoc(chatRef(database, CHAT), {
      lastProposalAt: Timestamp.fromMillis(Date.now() - 61_000),
    }),
  );
}

/** Open a message as the app does, from its stored fields. */
async function openAs(database: Firestore, messageId: string): Promise<void> {
  return markOpened(database, CHAT, await messageNow(messageId));
}

async function liveQuery(database: Firestore) {
  const lastSeq = Number((await chatNow())?.lastSeq ?? 0);
  return liveMessages(database, CHAT, lastSeq, 2_000);
}

/** Send as the app does, numbered from the chat's current `lastSeq`. */
async function send(
  database: Firestore,
  uid: string,
  settings: TimeSettings,
  text: string,
  nowMillis: number = Date.now(),
): Promise<string> {
  const lastSeq = Number((await chatNow())?.lastSeq ?? 0);
  return sendMessage(
    database,
    uid,
    { id: CHAT, ...settings, lastSeq },
    text,
    [],
    nowMillis,
  );
}

describe("firestore rules", () => {
  beforeAll(async () => {
    // Every refusal the suite expects would otherwise print a stack.
    setLogLevel("silent");
    const [host, port] = (
      process.env.FIRESTORE_EMULATOR_HOST ?? "127.0.0.1:8080"
    ).split(":");
    testEnv = await initializeTestEnvironment({
      projectId: "demo-volley-rules",
      firestore: {
        rules: readFileSync(
          new URL("../../firebase/firestore.rules", import.meta.url),
          "utf8",
        ),
        host,
        port: Number(port),
      },
    });
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  describe("sign-in", () => {
    it("refuses a session without a phone", async () => {
      await assertFails(createChat(phoneless(ALICE), ALICE, CHAT, "Bob", DAY));
      await assertFails(createChat(anon(), ALICE, CHAT, "Bob", DAY));
    });
  });

  describe("creating a link", () => {
    it("lets a signed-in user create a chat with their title", async () => {
      await assertSucceeds(
        createChat(phoned(ALICE), ALICE, CHAT, "Bob from work", DAY),
      );
    });

    it("requires the title in the same batch", async () => {
      await assertFails(
        setDoc(chatRef(phoned(ALICE), CHAT), {
          creatorUid: ALICE,
          joinerUid: null,
          members: [ALICE],
          status: "OPEN",
          lookBackSeconds: 0,
          viewSeconds: 0,
          lastSenderUid: null,
          lastMessageId: null,
          lastSentAt: null,
          proposal: null,
          createdAt: serverTimestamp(),
          joinedAt: null,
        }),
      );
    });

    it("refuses a guessable id, a setting outside the menu, or a chat for someone else", async () => {
      await assertFails(createChat(phoned(ALICE), ALICE, "short", "Bob", DAY));
      await assertFails(
        createChat(phoned(ALICE), ALICE, CHAT, "Bob", {
          lookBackSeconds: 5,
          viewSeconds: 0,
          maxVolleys: 0,
        }),
      );
      await assertFails(createChat(phoned(ALICE), BOB, CHAT, "Bob", DAY));
    });

    it("refuses an empty or overlong title", async () => {
      await assertFails(createChat(phoned(ALICE), ALICE, CHAT, "", DAY));
      await assertFails(
        createChat(phoned(ALICE), ALICE, CHAT, "x".repeat(81), DAY),
      );
    });

    it("lets anyone with the link see an open chat, signed in or not", async () => {
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY, "Sam");
      const snapshot = await assertSucceeds(getDoc(chatRef(phoned(BOB), CHAT)));
      expect(snapshot.data()?.lookBackSeconds).toBe(86400);
      const signedOut = await assertSucceeds(getDoc(chatRef(anon(), CHAT)));
      expect(signedOut.data()?.inviterName).toBe("Sam");
      await assertFails(getDocs(collection(anon(), "chats")));
    });

    it("shows a joined chat only to its members, signed out or not", async () => {
      await joined();
      await assertFails(getDoc(chatRef(anon(), CHAT)));
      await assertFails(getDoc(chatRef(phoned(CAROL), CHAT)));
      await assertSucceeds(getDoc(chatRef(phoned(BOB), CHAT)));
    });

    it("reads a missing or ended chat as such when signed out", async () => {
      const missing = await assertSucceeds(
        getDoc(chatRef(anon(), "nothing0123456789abcd")),
      );
      expect(missing.exists()).toBe(false);
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY);
      await cancelChat(phoned(ALICE), ALICE, CHAT);
      const ended = await assertSucceeds(getDoc(chatRef(anon(), CHAT)));
      expect(ended.data()).toEqual({
        status: "ENDED",
        endedAt: expect.any(Timestamp),
      });
    });

    it("reads a missing chat as missing", async () => {
      const snapshot = await assertSucceeds(
        getDoc(chatRef(phoned(BOB), "nothing0123456789abcd")),
      );
      expect(snapshot.exists()).toBe(false);
    });

    it("lets the creator cancel before anyone joins, and nobody else", async () => {
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY);
      await assertFails(cancelChat(phoned(BOB), BOB, CHAT));
      await assertSucceeds(cancelChat(phoned(ALICE), ALICE, CHAT));
      expect(await chatNow()).toEqual({
        status: "ENDED",
        endedAt: expect.any(Timestamp),
      });
      const title = await admin((database) =>
        getDoc(titleRef(database, ALICE, CHAT)),
      );
      expect(title.exists()).toBe(false);
    });

    it("keeps a cancelled link's id from being made again", async () => {
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY);
      await cancelChat(phoned(ALICE), ALICE, CHAT);
      await assertFails(createChat(phoned(CAROL), CAROL, CHAT, "mine", DAY));
      await assertFails(createChat(phoned(ALICE), ALICE, CHAT, "again", DAY));
      const snapshot = await assertSucceeds(getDoc(chatRef(phoned(BOB), CHAT)));
      expect(snapshot.data()?.status).toBe("ENDED");
    });

    it("is never deleted, by anyone", async () => {
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY);
      await assertFails(deleteDoc(chatRef(phoned(ALICE), CHAT)));
      await assertFails(deleteDoc(chatRef(phoned(BOB), CHAT)));
      await joinChat(
        phoned(BOB),
        BOB,
        { id: CHAT, creatorUid: ALICE, ...DAY },
        "A",
      );
      await assertFails(deleteDoc(chatRef(phoned(ALICE), CHAT)));
    });
  });

  describe("titles", () => {
    it("are private to their owner", async () => {
      await joined();
      await assertSucceeds(getDoc(titleRef(phoned(ALICE), ALICE, CHAT)));
      await assertFails(getDoc(titleRef(phoned(BOB), ALICE, CHAT)));
      await assertFails(
        getDocs(collection(phoned(BOB), "users", ALICE, "chats")),
      );
      await assertSucceeds(
        getDocs(collection(phoned(BOB), "users", BOB, "chats")),
      );
    });

    it("can only be made for a chat you are in", async () => {
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY);
      await assertFails(
        setDoc(titleRef(phoned(CAROL), CAROL, CHAT), {
          title: "sneaky",
          createdAt: serverTimestamp(),
        }),
      );
    });

    it("can be renamed by their owner, as often as they like, and nobody else", async () => {
      await joined();
      await assertSucceeds(
        renameTitle(phoned(ALICE), ALICE, CHAT, "Bob, waffles"),
      );
      await assertSucceeds(renameTitle(phoned(ALICE), ALICE, CHAT, "Bob"));
      await assertFails(renameTitle(phoned(BOB), ALICE, CHAT, "hijacked"));
      await assertFails(renameTitle(phoned(ALICE), ALICE, CHAT, ""));
      await assertFails(
        updateDoc(titleRef(phoned(ALICE), ALICE, CHAT), {
          createdAt: serverTimestamp(),
        }),
      );
      const title = await admin((database) =>
        getDoc(titleRef(database, ALICE, CHAT)),
      );
      expect(title.data()?.title).toBe("Bob");
    });

    it("can't be deleted by the other member while the chat runs", async () => {
      await joined();
      await assertFails(deleteDoc(titleRef(phoned(BOB), ALICE, CHAT)));
      await assertSucceeds(deleteDoc(titleRef(phoned(BOB), BOB, CHAT)));
    });
  });

  describe("joining", () => {
    it("lets the first other person join, once", async () => {
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY);
      await assertSucceeds(
        joinChat(
          phoned(BOB),
          BOB,
          { id: CHAT, creatorUid: ALICE, ...DAY },
          "Alice",
        ),
      );
      const chat = await chatNow();
      expect(chat?.members).toEqual([ALICE, BOB]);
      expect(chat?.status).toBe("JOINED");
      await assertFails(
        joinChat(
          phoned(CAROL),
          CAROL,
          { id: CHAT, creatorUid: ALICE, ...DAY },
          "x",
        ),
      );
    });

    it("refuses the creator joining their own link", async () => {
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY);
      await assertFails(
        joinChat(
          phoned(ALICE),
          ALICE,
          { id: CHAT, creatorUid: ALICE, ...DAY },
          "me",
        ),
      );
    });

    it("requires the joiner's title and no other changes", async () => {
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY);
      await assertFails(
        updateDoc(chatRef(phoned(BOB), CHAT), {
          joinerUid: BOB,
          members: [ALICE, BOB],
          status: "JOINED",
          joinedAt: serverTimestamp(),
        }),
      );
      const bob = phoned(BOB);
      const batch = writeBatch(bob);
      batch.update(chatRef(bob, CHAT), {
        joinerUid: BOB,
        members: [ALICE, BOB],
        status: "JOINED",
        joinedAt: serverTimestamp(),
        lookBackSeconds: 0,
      });
      batch.set(titleRef(bob, BOB, CHAT), {
        title: "Alice",
        createdAt: serverTimestamp(),
      });
      await assertFails(batch.commit());
    });

    it("shuts a third person out once joined", async () => {
      await joined();
      await assertFails(getDoc(chatRef(phoned(CAROL), CHAT)));
      await assertSucceeds(getDoc(chatRef(phoned(ALICE), CHAT)));
      await assertSucceeds(getDoc(chatRef(phoned(BOB), CHAT)));
      await send(phoned(ALICE), ALICE, DAY, "hi");
      await assertFails(getDocs(await liveQuery(phoned(CAROL))));
      await assertFails(send(phoned(CAROL), CAROL, DAY, "me too"));
    });

    it("lists chats only to their members", async () => {
      await joined();
      const mine = await assertSucceeds(
        getDocs(
          query(
            collection(phoned(BOB), "chats"),
            where("members", "array-contains", BOB),
          ),
        ),
      );
      expect(mine.size).toBe(1);
      await assertFails(getDocs(collection(phoned(CAROL), "chats")));
      await assertFails(
        getDocs(
          query(
            collection(phoned(CAROL), "chats"),
            where("members", "array-contains", ALICE),
          ),
        ),
      );
    });
  });

  describe("turns", () => {
    it("lets either person send first", async () => {
      await joined();
      await assertSucceeds(send(phoned(BOB), BOB, DAY, "hey"));
    });

    it("alternates, refusing a second message before a reply", async () => {
      await joined();
      await assertSucceeds(send(phoned(ALICE), ALICE, DAY, "one"));
      await assertFails(send(phoned(ALICE), ALICE, DAY, "two"));
      await assertSucceeds(send(phoned(BOB), BOB, DAY, "reply"));
      await assertSucceeds(send(phoned(ALICE), ALICE, DAY, "two"));
    });

    it("refuses a message without the turn passing in the same batch", async () => {
      await joined();
      const database = phoned(ALICE);
      await assertFails(
        setDoc(doc(collection(database, "chats", CHAT, "messages")), {
          senderUid: ALICE,
          text: "sneak",
          sentAt: serverTimestamp(),
          expiresAt: Timestamp.fromMillis(Date.now() + 3_000_000),
          openedAt: null,
          lookBackSeconds: 86400,
          viewSeconds: 0,
        }),
      );
    });

    it("refuses passing the turn without a message", async () => {
      await joined();
      await assertFails(
        updateDoc(chatRef(phoned(ALICE), CHAT), {
          lastSenderUid: ALICE,
          lastMessageId: "nothing0123456789abcd",
          lastSentAt: serverTimestamp(),
        }),
      );
    });

    it("refuses passing the turn by pointing at an old message", async () => {
      await joined();
      const first = await send(phoned(ALICE), ALICE, DAY, "one");
      await send(phoned(BOB), BOB, DAY, "two");
      await assertFails(
        updateDoc(chatRef(phoned(ALICE), CHAT), {
          lastSenderUid: ALICE,
          lastMessageId: first,
          lastSentAt: serverTimestamp(),
        }),
      );
    });

    it("refuses sending as someone else, or with settings that aren't the chat's", async () => {
      await joined();
      await assertFails(send(phoned(ALICE), BOB, DAY, "as bob"));
      await assertFails(
        send(
          phoned(ALICE),
          ALICE,
          { lookBackSeconds: 0, viewSeconds: 0, maxVolleys: 0 },
          "keep forever",
        ),
      );
    });

    it("takes a device clock a few hours off, but no expiry outside the later half of the look-back", async () => {
      await joined();
      const hour = 3_600_000;
      await assertSucceeds(
        send(phoned(ALICE), ALICE, DAY, "fast", Date.now() + 5 * hour),
      );
      await assertSucceeds(
        send(phoned(BOB), BOB, DAY, "slow", Date.now() - 5 * hour),
      );
      await assertFails(
        send(phoned(ALICE), ALICE, DAY, "late", Date.now() + 7 * hour),
      );
      await assertFails(
        send(phoned(ALICE), ALICE, DAY, "early", Date.now() - 7 * hour),
      );
    });

    it("INSTANT: refuses a message made to expire before it could be read", async () => {
      await joined();
      const database = phoned(ALICE);
      const message = doc(collection(database, "chats", CHAT, "messages"));
      const batch = writeBatch(database);
      batch.set(message, {
        senderUid: ALICE,
        text: "gone",
        sentAt: serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + 1_500),
        openedAt: null,
        lookBackSeconds: 86400,
        viewSeconds: 0,
        maxVolleys: 0,
        seq: 1,
        dropsAtSeq: NEVER_DROPS,
      });
      batch.update(chatRef(database, CHAT), {
        lastSenderUid: ALICE,
        lastMessageId: message.id,
        lastSentAt: serverTimestamp(),
        lastSeq: 1,
        [`unseen.${message.id}`]: {
          seq: 1,
          senderUid: ALICE,
          sentAt: serverTimestamp(),
          lookBackSeconds: 86400,
          dropsAtSeq: NEVER_DROPS,
        },
      });
      await assertFails(batch.commit());
    });

    it("refuses anything but forever as the expiry with look-back off", async () => {
      const KEEP: TimeSettings = {
        lookBackSeconds: 0,
        viewSeconds: 0,
        maxVolleys: 0,
      };
      await joined(KEEP);
      await assertFails(
        send(phoned(ALICE), ALICE, { ...KEEP, lookBackSeconds: 3600 }, "soon"),
      );
      await assertSucceeds(send(phoned(ALICE), ALICE, KEEP, "kept"));
    });

    it("BLOAT: refuses a message id that isn't a Firestore auto id", async () => {
      const KEEP: TimeSettings = {
        lookBackSeconds: 0,
        viewSeconds: 0,
        maxVolleys: 0,
      };
      await joined(KEEP);
      const database = phoned(ALICE);
      for (const messageId of [
        "x".repeat(1400),
        "short",
        "has.dots.in.it.0123",
      ]) {
        const message = doc(database, "chats", CHAT, "messages", messageId);
        const batch = writeBatch(database);
        batch.set(message, {
          senderUid: ALICE,
          text: "x",
          sentAt: serverTimestamp(),
          expiresAt: FOREVER,
          openedAt: null,
          lookBackSeconds: 0,
          viewSeconds: 0,
          maxVolleys: 0,
          seq: 1,
          dropsAtSeq: NEVER_DROPS,
        });
        batch.update(chatRef(database, CHAT), {
          lastSenderUid: ALICE,
          lastMessageId: messageId,
          lastSentAt: serverTimestamp(),
          lastSeq: 1,
          [`unseen.${messageId}`]: {
            seq: 1,
            senderUid: ALICE,
            sentAt: serverTimestamp(),
            lookBackSeconds: 0,
            dropsAtSeq: NEVER_DROPS,
          },
        });
        await assertFails(batch.commit());
      }
    });

    it("lets the creator alone write once before anyone joined", async () => {
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY);
      await assertFails(send(phoned(BOB), BOB, DAY, "me first"));
      await assertSucceeds(send(phoned(ALICE), ALICE, DAY, "hello?"));
      await assertFails(send(phoned(ALICE), ALICE, DAY, "hello again?"));
      await joinChat(
        phoned(BOB),
        BOB,
        { id: CHAT, creatorUid: ALICE, ...DAY },
        "Alice",
      );
      await assertSucceeds(send(phoned(BOB), BOB, DAY, "hi!"));
    });

    it("refuses an empty message", async () => {
      await joined();
      await assertFails(send(phoned(ALICE), ALICE, DAY, ""));
    });
  });

  describe("invites", () => {
    const QUICK: TimeSettings = {
      lookBackSeconds: 3600,
      viewSeconds: 10,
      maxVolleys: 1,
    };

    it("carry an optional, trimmed, short inviter name", async () => {
      await assertFails(
        createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY, "x".repeat(41)),
      );
      await assertSucceeds(createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY));
      expect((await chatNow())?.inviterName).toBe("");
      await assertFails(
        updateDoc(chatRef(phoned(ALICE), CHAT), { inviterName: " Sam" }),
      );
      await assertFails(
        updateDoc(chatRef(phoned(ALICE), CHAT), { inviterName: 7 }),
      );
    });

    it("still take a create and a join from a client that predates names", async () => {
      const alice = phoned(ALICE);
      const create = writeBatch(alice);
      create.set(chatRef(alice, CHAT), {
        creatorUid: ALICE,
        joinerUid: null,
        members: [ALICE],
        status: "OPEN",
        ...DAY,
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
      });
      create.set(titleRef(alice, ALICE, CHAT), {
        title: "Bob",
        createdAt: serverTimestamp(),
      });
      await assertSucceeds(create.commit());
      const oldJoin = (database: Firestore) => {
        const batch = writeBatch(database);
        batch.update(chatRef(database, CHAT), {
          joinerUid: BOB,
          members: [ALICE, BOB],
          status: "JOINED",
          joinedAt: serverTimestamp(),
        });
        batch.set(titleRef(database, BOB, CHAT), {
          title: "Alice",
          createdAt: serverTimestamp(),
        });
        return batch.commit();
      };
      await assertSucceeds(oldJoin(phoned(BOB)));
      await testEnv.clearFirestore();
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY, "Sam");
      await assertSucceeds(oldJoin(phoned(BOB)));
    });

    it("lose the inviter name on the app's join, so none outlives the invite", async () => {
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY, "Sam");
      const bob = phoned(BOB);
      await assertSucceeds(
        joinChat(bob, BOB, { id: CHAT, creatorUid: ALICE, ...DAY }, "Sam"),
      );
      expect(Object.keys((await chatNow()) ?? {})).not.toContain("inviterName");
    });

    it("can be changed by their creator alone, until someone joins", async () => {
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY, "Sam");
      await assertFails(editInvite(phoned(BOB), CHAT, QUICK, "Bob"));
      await assertFails(
        editInvite(phoned(ALICE), CHAT, { ...QUICK, maxVolleys: 2 }, "Sam"),
      );
      await assertSucceeds(editInvite(phoned(ALICE), CHAT, QUICK, ""));
      const chat = await chatNow();
      expect(chat?.viewSeconds).toBe(10);
      expect(chat?.inviterName).toBe("");
      await assertFails(
        updateDoc(chatRef(phoned(ALICE), CHAT), { lastSeq: 5 }),
      );
      await joinChat(
        phoned(BOB),
        BOB,
        { id: CHAT, creatorUid: ALICE, ...QUICK },
        "Sam",
      );
      await assertFails(editInvite(phoned(ALICE), CHAT, DAY, "Sam"));
    });

    it("turn a settings change after the first message into a request the joiner answers", async () => {
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY, "Sam");
      await assertFails(proposeSettings(phoned(ALICE), ALICE, CHAT, QUICK));
      await send(phoned(ALICE), ALICE, DAY, "hi, it's Sam");
      await assertFails(editInvite(phoned(ALICE), CHAT, QUICK, "Sam"));
      await assertSucceeds(editInvite(phoned(ALICE), CHAT, DAY, "Sam L."));
      await assertFails(proposeSettings(phoned(BOB), BOB, CHAT, QUICK));
      await assertSucceeds(proposeSettings(phoned(ALICE), ALICE, CHAT, QUICK));
      await assertSucceeds(
        replaceProposal(phoned(ALICE), ALICE, CHAT, {
          ...QUICK,
          maxVolleys: 3,
        }),
      );
      await assertSucceeds(clearProposal(phoned(ALICE), CHAT));
      await ageLastProposal();
      await proposeSettings(phoned(ALICE), ALICE, CHAT, QUICK);
      const proposal = (await chatNow())?.proposal;
      await assertFails(acceptProposal(phoned(BOB), CHAT, proposal));
      await assertSucceeds(
        joinChat(
          phoned(BOB),
          BOB,
          { id: CHAT, creatorUid: ALICE, ...DAY },
          "S",
        ),
      );
      const joinedChat = await chatNow();
      expect(joinedChat?.proposal?.byUid).toBe(ALICE);
      expect(joinedChat?.lookBackSeconds).toBe(DAY.lookBackSeconds);
      await assertFails(send(phoned(BOB), BOB, DAY, "paused"));
      await assertSucceeds(acceptProposal(phoned(BOB), CHAT, proposal));
      expect((await chatNow())?.viewSeconds).toBe(QUICK.viewSeconds);
    });

    it("refuse a join made with settings changed since", async () => {
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY);
      await editInvite(phoned(ALICE), CHAT, QUICK, "");
      await assertFails(
        joinChat(
          phoned(BOB),
          BOB,
          { id: CHAT, creatorUid: ALICE, ...DAY },
          "A",
        ),
      );
      await assertSucceeds(
        joinChat(
          phoned(BOB),
          BOB,
          { id: CHAT, creatorUid: ALICE, ...QUICK },
          "A",
        ),
      );
    });

    it("show the creator's first message to anyone with the link while open", async () => {
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY);
      const first = await send(phoned(ALICE), ALICE, DAY, "it's Sam");
      const signedOut = await assertSucceeds(
        getDoc(messageRef(anon(), CHAT, first)),
      );
      expect(signedOut.data()?.text).toBe("it's Sam");
      await assertSucceeds(getDoc(messageRef(phoned(CAROL), CHAT, first)));
      await assertFails(getDocs(await liveQuery(anon())));
      await joinChat(
        phoned(BOB),
        BOB,
        { id: CHAT, creatorUid: ALICE, ...DAY },
        "Sam",
      );
      await assertFails(getDoc(messageRef(anon(), CHAT, first)));
      await assertFails(getDoc(messageRef(phoned(CAROL), CHAT, first)));
      await assertSucceeds(getDoc(messageRef(phoned(BOB), CHAT, first)));
    });

    it("show no other message, nor an expired first one, to a non-member", async () => {
      await createChat(phoned(ALICE), ALICE, CHAT, "Bob", DAY);
      await seedMessage("second0123456789abcd", { seq: 2 });
      await seedMessage("fromBob0123456789abc", { senderUid: BOB });
      await seedMessage("expired0123456789abc", {
        expiresAt: Timestamp.fromMillis(Date.now() - 1000),
      });
      for (const id of [
        "second0123456789abcd",
        "fromBob0123456789abc",
        "expired0123456789abc",
      ]) {
        await assertFails(getDoc(messageRef(anon(), CHAT, id)));
      }
    });
  });

  describe("proposals", () => {
    const WEEK: TimeSettings = {
      lookBackSeconds: 604800,
      viewSeconds: 60,
      maxVolleys: 0,
    };
    const QUICK_READ: TimeSettings = {
      lookBackSeconds: 86400,
      viewSeconds: 10,
      maxVolleys: 0,
    };

    it("block sending for both members until answered", async () => {
      await joined();
      await assertSucceeds(proposeSettings(phoned(ALICE), ALICE, CHAT, WEEK));
      await assertFails(send(phoned(ALICE), ALICE, DAY, "a"));
      await assertFails(send(phoned(BOB), BOB, DAY, "b"));
    });

    it("do not count as a turn", async () => {
      await joined();
      await send(phoned(ALICE), ALICE, DAY, "one");
      await assertSucceeds(proposeSettings(phoned(ALICE), ALICE, CHAT, WEEK));
      await assertSucceeds(clearProposal(phoned(ALICE), CHAT));
      expect((await chatNow())?.lastSenderUid).toBe(ALICE);
      await assertFails(send(phoned(ALICE), ALICE, DAY, "two"));
    });

    it("apply on accept to messages sent afterwards", async () => {
      await joined();
      const before = await send(phoned(ALICE), ALICE, DAY, "old rules");
      await proposeSettings(phoned(ALICE), ALICE, CHAT, WEEK);
      const proposal = (await chatNow())?.proposal;
      await assertFails(acceptProposal(phoned(ALICE), CHAT, proposal));
      await assertSucceeds(acceptProposal(phoned(BOB), CHAT, proposal));
      const chat = await chatNow();
      expect(chat?.lookBackSeconds).toBe(WEEK.lookBackSeconds);
      expect(chat?.viewSeconds).toBe(WEEK.viewSeconds);
      expect(chat?.proposal).toBeNull();
      expect((await messageNow(before)).lookBackSeconds).toBe(86400);
      await assertFails(send(phoned(BOB), BOB, DAY, "stale settings"));
      const after = await assertSucceeds(
        send(phoned(BOB), BOB, WEEK, "new rules"),
      );
      expect((await messageNow(after)).viewSeconds).toBe(60);
    });

    it("can only be accepted as proposed", async () => {
      await joined();
      await proposeSettings(phoned(ALICE), ALICE, CHAT, WEEK);
      await assertFails(
        updateDoc(chatRef(phoned(BOB), CHAT), {
          proposal: null,
          lookBackSeconds: 0,
          viewSeconds: 0,
        }),
      );
    });

    it("keep the old settings when declined or withdrawn", async () => {
      await joined();
      await proposeSettings(phoned(ALICE), ALICE, CHAT, WEEK);
      await assertSucceeds(clearProposal(phoned(BOB), CHAT));
      expect((await chatNow())?.lookBackSeconds).toBe(86400);
      await ageLastProposal();
      await proposeSettings(phoned(BOB), BOB, CHAT, WEEK);
      await assertSucceeds(clearProposal(phoned(BOB), CHAT));
      expect((await chatNow())?.lookBackSeconds).toBe(86400);
      await assertSucceeds(send(phoned(ALICE), ALICE, DAY, "free again"));
    });

    it("SPAM: allow one proposal a minute per chat, whoever asks, kept through withdrawing", async () => {
      await joined();
      await assertSucceeds(proposeSettings(phoned(ALICE), ALICE, CHAT, WEEK));
      await assertSucceeds(clearProposal(phoned(ALICE), CHAT));
      await assertFails(proposeSettings(phoned(ALICE), ALICE, CHAT, WEEK));
      await assertFails(proposeSettings(phoned(BOB), BOB, CHAT, WEEK));
      await assertFails(
        updateDoc(chatRef(phoned(ALICE), CHAT), { lastProposalAt: null }),
      );
      await ageLastProposal();
      await assertSucceeds(proposeSettings(phoned(BOB), BOB, CHAT, WEEK));
      await assertSucceeds(
        acceptProposal(phoned(ALICE), CHAT, (await chatNow())?.proposal),
      );
      await assertFails(proposeSettings(phoned(ALICE), ALICE, CHAT, DAY));
    });

    it("allow a proposal on a chat made before proposals were timed", async () => {
      await joined();
      await admin((database) =>
        updateDoc(chatRef(database, CHAT), { lastProposalAt: deleteField() }),
      );
      await assertSucceeds(proposeSettings(phoned(ALICE), ALICE, CHAT, WEEK));
    });

    it("let the proposer revise a pending proposal in place, at once and again", async () => {
      await joined();
      await proposeSettings(phoned(ALICE), ALICE, CHAT, WEEK);
      const asked = await chatNow();
      await assertSucceeds(
        replaceProposal(phoned(ALICE), ALICE, CHAT, QUICK_READ),
      );
      await assertSucceeds(replaceProposal(phoned(ALICE), ALICE, CHAT, WEEK));
      const revised = await chatNow();
      expect(revised?.proposal.byUid).toBe(ALICE);
      expect(revised?.proposal.viewSeconds).toBe(WEEK.viewSeconds);
      expect(revised?.lastProposalAt).toEqual(asked?.lastProposalAt);
      await assertFails(send(phoned(BOB), BOB, DAY, "still paused"));
    });

    it("let the other member counter, which the proposer then answers", async () => {
      await joined();
      await proposeSettings(phoned(ALICE), ALICE, CHAT, WEEK);
      await assertSucceeds(replaceProposal(phoned(BOB), BOB, CHAT, QUICK_READ));
      const countered = (await chatNow())?.proposal;
      expect(countered.byUid).toBe(BOB);
      await assertFails(acceptProposal(phoned(BOB), CHAT, countered));
      await assertSucceeds(acceptProposal(phoned(ALICE), CHAT, countered));
      expect((await chatNow())?.viewSeconds).toBe(QUICK_READ.viewSeconds);
    });

    it("refuse accepting a version that was since replaced", async () => {
      await joined();
      await proposeSettings(phoned(ALICE), ALICE, CHAT, WEEK);
      const seen = (await chatNow())?.proposal;
      await replaceProposal(phoned(ALICE), ALICE, CHAT, QUICK_READ);
      await assertFails(acceptProposal(phoned(BOB), CHAT, seen));
      expect((await chatNow())?.lookBackSeconds).toBe(86400);
    });

    it("refuse replacing with nothing pending, the same values, no change, someone else's name, or a stranger", async () => {
      await joined();
      await assertFails(replaceProposal(phoned(ALICE), ALICE, CHAT, WEEK));
      await proposeSettings(phoned(ALICE), ALICE, CHAT, WEEK);
      await assertFails(replaceProposal(phoned(ALICE), ALICE, CHAT, WEEK));
      await assertFails(replaceProposal(phoned(BOB), BOB, CHAT, DAY));
      await assertFails(replaceProposal(phoned(BOB), ALICE, CHAT, QUICK_READ));
      await assertFails(
        replaceProposal(phoned(CAROL), CAROL, CHAT, QUICK_READ),
      );
      await assertFails(
        updateDoc(chatRef(phoned(ALICE), CHAT), {
          proposal: { ...QUICK_READ, byUid: ALICE, at: serverTimestamp() },
          lastProposalAt: serverTimestamp(),
        }),
      );
    });

    it("refuse a second proposal, a no-op, someone else's name, or a stranger", async () => {
      await joined();
      await assertFails(proposeSettings(phoned(ALICE), ALICE, CHAT, DAY));
      await assertFails(proposeSettings(phoned(ALICE), BOB, CHAT, WEEK));
      await assertFails(proposeSettings(phoned(CAROL), CAROL, CHAT, WEEK));
      await proposeSettings(phoned(ALICE), ALICE, CHAT, WEEK);
      await assertFails(proposeSettings(phoned(BOB), BOB, CHAT, WEEK));
      await assertFails(clearProposal(phoned(CAROL), CHAT));
    });
  });

  describe("expiry", () => {
    it("refuses reading an expired message, by get or by query", async () => {
      await joined();
      await seedMessage("expired", {
        expiresAt: Timestamp.fromMillis(Date.now() - 1_000),
      });
      await seedMessage("live", {});
      await assertFails(getDoc(messageRef(phoned(ALICE), CHAT, "expired")));
      await assertSucceeds(getDoc(messageRef(phoned(ALICE), CHAT, "live")));
      await assertFails(
        getDocs(collection(phoned(ALICE), "chats", CHAT, "messages")),
      );
      const live = await assertSucceeds(
        getDocs(await liveQuery(phoned(ALICE))),
      );
      expect(live.docs.map((message) => message.id)).toEqual(["live"]);
    });

    it("refuses a query whose floor is in the past", async () => {
      await joined();
      await assertFails(getDocs(liveMessages(phoned(ALICE), CHAT, 0, -60_000)));
    });

    it("lets a member delete an expired message, but not a live one", async () => {
      await joined();
      await seedMessage("expired", {
        expiresAt: Timestamp.fromMillis(Date.now() - 1_000),
      });
      await seedMessage("live", {});
      await assertFails(deleteMessage(phoned(CAROL), CHAT, "expired"));
      await assertFails(deleteMessage(phoned(BOB), CHAT, "live"));
      await assertSucceeds(deleteMessage(phoned(BOB), CHAT, "expired"));
    });

    it("INSTANT: never revives an expired message by settling", async () => {
      await joined();
      await seedMessage("expired", {
        sentAt: Timestamp.fromMillis(Date.now() - 86_401_000),
        lookBackSeconds: 86400,
        expiresAt: Timestamp.fromMillis(Date.now() - 1_000),
      });
      const message = await messageNow("expired");
      await assertFails(settleExpiry(phoned(BOB), CHAT, message));
    });

    it("HALF: puts right a provisional expiry that passed early, without reading it", async () => {
      const HOUR: TimeSettings = {
        lookBackSeconds: 3600,
        viewSeconds: 0,
        maxVolleys: 0,
      };
      await joined(HOUR);
      const sentAt = Timestamp.now();
      await seedMessage("early", {
        ...HOUR,
        sentAt,
        expiresAt: Timestamp.fromMillis(sentAt.toMillis() - 1_000),
      });
      await admin((database) =>
        updateDoc(chatRef(database, CHAT), {
          lastSenderUid: ALICE,
          lastMessageId: "early",
          lastSeq: 1,
          "unseen.early": {
            seq: 1,
            senderUid: ALICE,
            sentAt,
            lookBackSeconds: 3600,
            dropsAtSeq: NEVER_DROPS,
          },
        }),
      );
      await assertFails(getDoc(messageRef(phoned(BOB), CHAT, "early")));
      await assertFails(
        updateDoc(messageRef(phoned(BOB), CHAT, "early"), {
          expiresAt: Timestamp.fromMillis(sentAt.toMillis() + 3_601_000),
        }),
      );
      await assertSucceeds(
        settleFromUnseen(phoned(BOB), CHAT, {
          id: "early",
          sentAt,
          lookBackSeconds: 3600,
        }),
      );
      await assertSucceeds(openAs(phoned(BOB), "early"));
    });

    it("settles a provisional expiry to exactly the look-back", async () => {
      await joined();
      const sent = await send(phoned(ALICE), ALICE, DAY, "hi");
      const message = await messageNow(sent);
      expect(message.expiresAt.isEqual(dueAt(message))).toBe(false);
      await assertFails(
        updateDoc(messageRef(phoned(BOB), CHAT, sent), {
          expiresAt: Timestamp.fromMillis(Date.now() + 9e9),
        }),
      );
      await assertFails(settleExpiry(phoned(CAROL), CHAT, message));
      await assertSucceeds(settleExpiry(phoned(BOB), CHAT, message));
      const settled = await messageNow(sent);
      expect(settled.expiresAt.isEqual(dueAt(settled))).toBe(true);
      expect(settled.expiresAt.seconds - settled.sentAt.seconds).toBe(86400);
    });

    it("keeps a message forever with both settings off", async () => {
      await joined({ lookBackSeconds: 0, viewSeconds: 0, maxVolleys: 0 });
      const sent = await send(
        phoned(ALICE),
        ALICE,
        { lookBackSeconds: 0, viewSeconds: 0, maxVolleys: 0 },
        "forever",
      );
      const message = await messageNow(sent);
      expect(message.expiresAt.isEqual(FOREVER)).toBe(true);
      await openAs(phoned(BOB), sent);
      expect(dueAt(await messageNow(sent)).isEqual(FOREVER)).toBe(true);
    });
  });

  describe("max volleys", () => {
    const KEEP_ONE: TimeSettings = {
      lookBackSeconds: 0,
      viewSeconds: 0,
      maxVolleys: 1,
    };
    const KEEP_THREE: TimeSettings = { ...KEEP_ONE, maxVolleys: 3 };

    it("numbers messages and refuses a skipped or repeated number", async () => {
      await joined(KEEP_THREE);
      const first = await send(phoned(ALICE), ALICE, KEEP_THREE, "one");
      expect((await messageNow(first)).seq).toBe(1);
      expect((await messageNow(first)).dropsAtSeq).toBe(4);
      await assertFails(
        sendMessage(
          phoned(BOB),
          BOB,
          { id: CHAT, ...KEEP_THREE, lastSeq: 0 },
          "repeat",
        ),
      );
      await assertFails(
        sendMessage(
          phoned(BOB),
          BOB,
          { id: CHAT, ...KEEP_THREE, lastSeq: 5 },
          "skip",
        ),
      );
      await assertSucceeds(send(phoned(BOB), BOB, KEEP_THREE, "two"));
      expect((await chatNow())?.lastSeq).toBe(2);
    });

    it("refuses a message claiming a longer life than the limit", async () => {
      await joined(KEEP_ONE);
      const database = phoned(ALICE);
      const message = doc(collection(database, "chats", CHAT, "messages"));
      const batch = writeBatch(database);
      batch.set(message, {
        senderUid: ALICE,
        text: "keep me",
        sentAt: serverTimestamp(),
        expiresAt: FOREVER,
        openedAt: null,
        lookBackSeconds: 0,
        viewSeconds: 0,
        maxVolleys: 1,
        seq: 1,
        dropsAtSeq: NEVER_DROPS,
      });
      batch.update(chatRef(database, CHAT), {
        lastSenderUid: ALICE,
        lastMessageId: message.id,
        lastSentAt: serverTimestamp(),
        lastSeq: 1,
      });
      await assertFails(batch.commit());
    });

    it("makes a message unreadable once later ones push it past the limit", async () => {
      await joined(KEEP_ONE);
      const first = await send(phoned(ALICE), ALICE, KEEP_ONE, "one");
      await assertSucceeds(getDoc(messageRef(phoned(BOB), CHAT, first)));
      await send(phoned(BOB), BOB, KEEP_ONE, "two");
      await assertFails(getDoc(messageRef(phoned(BOB), CHAT, first)));
      await assertFails(getDoc(messageRef(phoned(ALICE), CHAT, first)));
      const live = await assertSucceeds(
        getDocs(await liveQuery(phoned(ALICE))),
      );
      expect(live.docs.map((entry) => entry.data().text)).toEqual(["two"]);
      await assertFails(getDocs(liveMessages(phoned(ALICE), CHAT, 0, 2_000)));
    });

    it("lets the pushing send delete the dropped message in the same batch", async () => {
      await joined(KEEP_ONE);
      const first = await send(phoned(ALICE), ALICE, KEEP_ONE, "one");
      await assertSucceeds(
        sendMessage(
          phoned(BOB),
          BOB,
          { id: CHAT, ...KEEP_ONE, lastSeq: 1 },
          "two",
          [first],
        ),
      );
      const left = await admin((database) =>
        getDocs(collection(database, "chats", CHAT, "messages")),
      );
      expect(left.docs.map((entry) => entry.data().text)).toEqual(["two"]);
    });

    it("lets a member delete a dropped message later, but not a kept one", async () => {
      await joined(KEEP_THREE);
      const first = await send(phoned(ALICE), ALICE, KEEP_THREE, "one");
      await send(phoned(BOB), BOB, KEEP_THREE, "two");
      await assertFails(deleteMessage(phoned(BOB), CHAT, first));
      await send(phoned(ALICE), ALICE, KEEP_THREE, "three");
      await send(phoned(BOB), BOB, KEEP_THREE, "four");
      await assertFails(deleteMessage(phoned(CAROL), CHAT, first));
      await assertSucceeds(deleteMessage(phoned(ALICE), CHAT, first));
    });

    it("keeps every message with the limit off", async () => {
      await joined();
      const first = await send(phoned(ALICE), ALICE, DAY, "one");
      expect((await messageNow(first)).dropsAtSeq).toBe(NEVER_DROPS);
      for (let turn = 0; turn < 4; turn += 1) {
        const sender = turn % 2 === 0 ? BOB : ALICE;
        await send(phoned(sender), sender, DAY, `reply ${turn}`);
      }
      await assertSucceeds(getDoc(messageRef(phoned(BOB), CHAT, first)));
    });

    it("changes by proposal, for messages sent afterwards", async () => {
      await joined(KEEP_THREE);
      const before = await send(phoned(ALICE), ALICE, KEEP_THREE, "old");
      await assertSucceeds(
        proposeSettings(phoned(ALICE), ALICE, CHAT, KEEP_ONE),
      );
      const proposal = (await chatNow())?.proposal;
      expect(proposal.maxVolleys).toBe(1);
      await assertSucceeds(acceptProposal(phoned(BOB), CHAT, proposal));
      expect((await chatNow())?.maxVolleys).toBe(1);
      await assertFails(send(phoned(BOB), BOB, KEEP_THREE, "stale"));
      const after = await assertSucceeds(
        send(phoned(BOB), BOB, KEEP_ONE, "new"),
      );
      expect((await messageNow(after)).dropsAtSeq).toBe(3);
      expect((await messageNow(before)).dropsAtSeq).toBe(4);
    });

    it("refuses a limit outside the menu", async () => {
      await assertFails(
        createChat(phoned(ALICE), ALICE, CHAT, "Bob", {
          ...KEEP_ONE,
          maxVolleys: 2,
        }),
      );
    });
  });

  describe("opening", () => {
    const VIEW: TimeSettings = {
      lookBackSeconds: 0,
      viewSeconds: 10,
      maxVolleys: 0,
    };

    it("lets only the recipient stamp it, only once, at the server's time", async () => {
      await joined(VIEW);
      const sent = await send(phoned(ALICE), ALICE, VIEW, "read me");
      await assertFails(openAs(phoned(ALICE), sent));
      await assertFails(openAs(phoned(CAROL), sent));
      await assertFails(
        updateDoc(messageRef(phoned(BOB), CHAT, sent), {
          openedAt: Timestamp.fromMillis(Date.now() + 3_600_000),
        }),
      );
      await assertSucceeds(openAs(phoned(BOB), sent));
      await assertFails(openAs(phoned(BOB), sent));
    });

    it("refuses changing anything else while stamping", async () => {
      await joined(VIEW);
      const sent = await send(phoned(ALICE), ALICE, VIEW, "read me");
      await assertFails(
        updateDoc(messageRef(phoned(BOB), CHAT, sent), {
          openedAt: serverTimestamp(),
          text: "edited",
        }),
      );
    });

    it("VIEW: brings the expiry within the time to view in the opening write itself", async () => {
      await joined({ lookBackSeconds: 86400, viewSeconds: 10, maxVolleys: 0 });
      const sent = await send(
        phoned(ALICE),
        ALICE,
        { lookBackSeconds: 86400, viewSeconds: 10, maxVolleys: 0 },
        "self-destruct",
      );
      await openAs(phoned(BOB), sent);
      const opened = await messageNow(sent);
      expect(opened.openedAt).not.toBeNull();
      expect(opened.expiresAt.toMillis()).toBeLessThanOrEqual(
        dueAt(opened).toMillis(),
      );
      expect(dueAt(opened).seconds - (opened.openedAt?.seconds ?? 0)).toBe(10);
    });

    it("refuses an opening that skips or stretches the view clock", async () => {
      await joined(VIEW);
      const sent = await send(phoned(ALICE), ALICE, VIEW, "read me");
      const message = await messageNow(sent);
      const opening = (expiresAt: Timestamp | null) => {
        const database = phoned(BOB);
        const batch = writeBatch(database);
        batch.update(
          messageRef(database, CHAT, sent),
          expiresAt === null
            ? { openedAt: serverTimestamp() }
            : { openedAt: serverTimestamp(), expiresAt },
        );
        batch.update(chatRef(database, CHAT), {
          [`unseen.${sent}`]: deleteField(),
          seen: {
            messageId: sent,
            sentAt: message.sentAt,
            openedAt: serverTimestamp(),
            lookBackSeconds: message.lookBackSeconds,
            viewSeconds: message.viewSeconds,
          },
        });
        return batch.commit();
      };
      await assertFails(opening(null));
      await assertFails(opening(Timestamp.fromMillis(Date.now() + 60_000)));
      await assertFails(opening(Timestamp.fromMillis(Date.now() - 1_000)));
      await assertSucceeds(opening(Timestamp.fromMillis(Date.now() + 7_500)));
    });

    it("OPEN-SHORT: refuses an opening that cuts the time to view short", async () => {
      const LONG: TimeSettings = {
        lookBackSeconds: 86400,
        viewSeconds: 3600,
        maxVolleys: 0,
      };
      await joined(LONG);
      const sent = await send(phoned(ALICE), ALICE, LONG, "read me slowly");
      const message = await messageNow(sent);
      const database = phoned(BOB);
      const batch = writeBatch(database);
      batch.update(messageRef(database, CHAT, sent), {
        openedAt: serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + 300),
      });
      batch.update(chatRef(database, CHAT), {
        [`unseen.${sent}`]: deleteField(),
        seen: {
          messageId: sent,
          sentAt: message.sentAt,
          openedAt: serverTimestamp(),
          lookBackSeconds: 86400,
          viewSeconds: 3600,
        },
      });
      await assertFails(batch.commit());
      await assertSucceeds(getDoc(messageRef(phoned(ALICE), CHAT, sent)));
    });

    it("settles the expiry to the time to view, by either member", async () => {
      await joined(VIEW);
      const sent = await send(phoned(ALICE), ALICE, VIEW, "read me");
      await openAs(phoned(BOB), sent);
      const opened = await messageNow(sent);
      await assertSucceeds(settleExpiry(phoned(ALICE), CHAT, opened));
      const settled = await messageNow(sent);
      expect(settled.openedAt).not.toBeNull();
      expect(settled.expiresAt.seconds - (settled.openedAt?.seconds ?? 0)).toBe(
        10,
      );
      expect(settled.expiresAt.nanoseconds).toBe(
        settled.openedAt?.nanoseconds ?? -1,
      );
    });

    it("takes the earlier of look-back and time to view", async () => {
      await joined();
      await seedMessage("both", {
        sentAt: Timestamp.fromMillis(Date.now() - 86_000_000),
        openedAt: Timestamp.now(),
        lookBackSeconds: 86400,
        viewSeconds: 3600,
        expiresAt: Timestamp.fromMillis(Date.now() + 300_000),
      });
      const message = await messageNow("both");
      expect(dueAt(message).seconds - message.sentAt.seconds).toBe(86400);
      await assertSucceeds(settleExpiry(phoned(BOB), CHAT, message));
    });
  });

  describe("missed messages", () => {
    const HOUR: TimeSettings = {
      lookBackSeconds: 3600,
      viewSeconds: 0,
      maxVolleys: 0,
    };
    const KEEP_ONE: TimeSettings = {
      lookBackSeconds: 0,
      viewSeconds: 0,
      maxVolleys: 1,
    };

    /** A send as the app makes it, with `unseen` overridden. */
    function sendWithUnseen(
      database: Firestore,
      record: Record<string, unknown>,
    ): Promise<void> {
      const message = doc(collection(database, "chats", CHAT, "messages"));
      const batch = writeBatch(database);
      batch.set(message, {
        senderUid: ALICE,
        text: "hi",
        sentAt: serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + 3_000_000),
        openedAt: null,
        lookBackSeconds: 3600,
        viewSeconds: 0,
        maxVolleys: 0,
        seq: 1,
        dropsAtSeq: NEVER_DROPS,
      });
      batch.update(chatRef(database, CHAT), {
        lastSenderUid: ALICE,
        lastMessageId: message.id,
        lastSentAt: serverTimestamp(),
        lastSeq: 1,
        [`unseen.${message.id}`]: {
          seq: 1,
          senderUid: ALICE,
          sentAt: serverTimestamp(),
          lookBackSeconds: 3600,
          dropsAtSeq: NEVER_DROPS,
          ...record,
        },
      });
      return batch.commit();
    }

    it("records every send as unseen, exactly", async () => {
      await joined(HOUR);
      await assertSucceeds(sendWithUnseen(phoned(ALICE), {}));
    });

    it("refuses a send whose unseen record is missing or faked", async () => {
      await joined(HOUR);
      const database = phoned(ALICE);
      const message = doc(collection(database, "chats", CHAT, "messages"));
      const batch = writeBatch(database);
      batch.set(message, {
        senderUid: ALICE,
        text: "hi",
        sentAt: serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + 3_000_000),
        openedAt: null,
        lookBackSeconds: 3600,
        viewSeconds: 0,
        maxVolleys: 0,
        seq: 1,
        dropsAtSeq: NEVER_DROPS,
      });
      batch.update(chatRef(database, CHAT), {
        lastSenderUid: ALICE,
        lastMessageId: message.id,
        lastSentAt: serverTimestamp(),
        lastSeq: 1,
      });
      await assertFails(batch.commit());
      await assertFails(sendWithUnseen(database, { lookBackSeconds: 0 }));
      await assertFails(sendWithUnseen(database, { senderUid: BOB }));
      await assertFails(sendWithUnseen(database, { dropsAtSeq: 2 }));
      await assertFails(
        sendWithUnseen(database, { sentAt: Timestamp.fromMillis(0) }),
      );
    });

    it("clears the record only by the recipient opening the message", async () => {
      await joined(HOUR);
      const sent = await send(phoned(ALICE), ALICE, HOUR, "hi");
      expect((await chatNow())?.unseen[sent]).toMatchObject({
        seq: 1,
        senderUid: ALICE,
        lookBackSeconds: 3600,
        dropsAtSeq: NEVER_DROPS,
      });
      const message = await messageNow(sent);
      const clear = {
        [`unseen.${sent}`]: deleteField(),
        seen: {
          messageId: sent,
          sentAt: message.sentAt,
          openedAt: serverTimestamp(),
          lookBackSeconds: 3600,
          viewSeconds: 0,
        },
      };
      await assertFails(updateDoc(chatRef(phoned(ALICE), CHAT), clear));
      await assertFails(updateDoc(chatRef(phoned(BOB), CHAT), clear));
      await assertFails(
        updateDoc(messageRef(phoned(BOB), CHAT, sent), {
          openedAt: serverTimestamp(),
        }),
      );
      const bob = phoned(BOB);
      const faked = writeBatch(bob);
      faked.update(messageRef(bob, CHAT, sent), {
        openedAt: serverTimestamp(),
      });
      faked.update(chatRef(bob, CHAT), {
        ...clear,
        seen: { ...clear.seen, viewSeconds: 3600 },
      });
      await assertFails(faked.commit());
      await assertSucceeds(openAs(phoned(BOB), sent));
      const chat = await chatNow();
      expect(chat?.unseen).toEqual({});
      expect(chat?.seen).toMatchObject({ messageId: sent, viewSeconds: 0 });
    });

    it("keeps the record of a message whose look-back passed unopened", async () => {
      await joined(HOUR);
      const sent = await send(phoned(ALICE), ALICE, HOUR, "hi");
      const past = Timestamp.fromMillis(Date.now() - 3_700_000);
      await admin(async (database) => {
        await updateDoc(chatRef(database, CHAT), {
          [`unseen.${sent}.sentAt`]: past,
        });
        await updateDoc(messageRef(database, CHAT, sent), {
          sentAt: past,
          expiresAt: Timestamp.fromMillis(past.toMillis() + 3_600_000),
        });
      });
      await assertFails(openAs(phoned(BOB), sent));
      await assertSucceeds(deleteMessage(phoned(BOB), CHAT, sent));
      expect(Object.keys((await chatNow())?.unseen ?? {})).toEqual([sent]);
    });

    it("keeps the record of a message dropped by the kept limit unopened", async () => {
      await joined(KEEP_ONE);
      const sent = await send(phoned(ALICE), ALICE, KEEP_ONE, "hi");
      await assertSucceeds(
        sendMessage(
          phoned(BOB),
          BOB,
          { id: CHAT, ...KEEP_ONE, lastSeq: 1 },
          "reply unseen",
        ),
      );
      // Still there, but past the limit, so it can't be opened.
      await assertFails(openAs(phoned(BOB), sent));
      const chat = await chatNow();
      expect(chat?.unseen[sent]?.dropsAtSeq).toBe(2);
      expect(chat?.lastSeq).toBe(2);
    });

    it("refuses hiding a missed record with a later send", async () => {
      await joined(KEEP_ONE);
      const sent = await send(phoned(ALICE), ALICE, KEEP_ONE, "hi");
      const database = phoned(BOB);
      const message = doc(collection(database, "chats", CHAT, "messages"));
      const batch = writeBatch(database);
      batch.set(message, {
        senderUid: BOB,
        text: "reply",
        sentAt: serverTimestamp(),
        expiresAt: FOREVER,
        openedAt: null,
        lookBackSeconds: 0,
        viewSeconds: 0,
        maxVolleys: 1,
        seq: 2,
        dropsAtSeq: 3,
      });
      batch.update(chatRef(database, CHAT), {
        lastSenderUid: BOB,
        lastMessageId: message.id,
        lastSentAt: serverTimestamp(),
        lastSeq: 2,
        [`unseen.${sent}`]: deleteField(),
        [`unseen.${message.id}`]: {
          seq: 2,
          senderUid: BOB,
          sentAt: serverTimestamp(),
          lookBackSeconds: 0,
          dropsAtSeq: 3,
        },
      });
      await assertFails(batch.commit());
    });
  });

  describe("devices", () => {
    // Shaped like an FCM registration token: an id, a colon, then the rest.
    const TOKEN = `dGVzdC1kZXZpY2U:APA91b${"x7_Kq-".repeat(24)}`;
    const OTHER = `b3RoZXI:APA91b${"Zz9-_q".repeat(24)}`;

    it("let a member register and forget their own device", async () => {
      await assertSucceeds(saveDevice(phoned(ALICE), ALICE, TOKEN));
      await assertSucceeds(saveDevice(phoned(ALICE), ALICE, TOKEN));
      await assertSucceeds(getDoc(deviceRef(phoned(ALICE), ALICE, TOKEN)));
      await assertSucceeds(removeDevice(phoned(ALICE), ALICE, TOKEN));
    });

    it("are private to their owner", async () => {
      await saveDevice(phoned(ALICE), ALICE, TOKEN);
      await assertFails(getDoc(deviceRef(phoned(BOB), ALICE, TOKEN)));
      await assertFails(
        getDocs(collection(phoned(BOB), "users", ALICE, "devices")),
      );
      await assertFails(removeDevice(phoned(BOB), ALICE, TOKEN));
      await assertFails(saveDevice(phoned(BOB), ALICE, OTHER));
      await assertFails(saveDevice(phoneless(ALICE), ALICE, OTHER));
    });

    it("DEVICES: refuse an id that isn't shaped like an FCM token", async () => {
      for (const fake of [
        "fake0",
        "x".repeat(99),
        `${"y".repeat(150)} `,

        "z".repeat(401),
      ]) {
        await assertFails(saveDevice(phoned(ALICE), ALICE, fake));
      }
    });

    it("refuse a record that doesn't match its id or carries more", async () => {
      await assertFails(
        setDoc(deviceRef(phoned(ALICE), ALICE, TOKEN), {
          token: OTHER,
          createdAt: serverTimestamp(),
        }),
      );
      await assertFails(
        setDoc(deviceRef(phoned(ALICE), ALICE, TOKEN), {
          token: TOKEN,
          createdAt: serverTimestamp(),
          name: "Alice's phone",
        }),
      );
    });
  });

  describe("ending", () => {
    it("lets either member end it, leaving a bare tombstone and the other's title for the function", async () => {
      await joined();
      await send(phoned(ALICE), ALICE, DAY, "one");
      await send(phoned(BOB), BOB, DAY, "two");
      await assertSucceeds(endChat(phoned(BOB), BOB, CHAT));
      expect(await chatNow()).toEqual({
        status: "ENDED",
        endedAt: expect.any(Timestamp),
      });
      const bobTitle = await admin((database) =>
        getDoc(titleRef(database, BOB, CHAT)),
      );
      expect(bobTitle.exists()).toBe(false);
      // Ending again, by either member, only clears their own title.
      await assertSucceeds(endChat(phoned(ALICE), ALICE, CHAT));
      await assertSucceeds(endChat(phoned(BOB), BOB, CHAT));
    });

    it("stops the link, sending and reading at once", async () => {
      await joined();
      const sent = await send(phoned(ALICE), ALICE, DAY, "one");
      await endChat(phoned(ALICE), ALICE, CHAT);
      await assertFails(send(phoned(BOB), BOB, DAY, "too late"));
      await assertFails(getDoc(messageRef(phoned(BOB), CHAT, sent)));
      await assertFails(getDocs(await liveQuery(phoned(ALICE))));
      await assertFails(
        joinChat(
          phoned(CAROL),
          CAROL,
          { id: CHAT, creatorUid: ALICE, ...DAY },
          "x",
        ),
      );
      await assertFails(
        updateDoc(chatRef(phoned(ALICE), CHAT), { status: "JOINED" }),
      );
    });

    it("refuses ending with anything left on the chat but the tombstone", async () => {
      await joined();
      await assertFails(
        updateDoc(chatRef(phoned(ALICE), CHAT), { status: "ENDED" }),
      );
      await assertFails(
        setDoc(chatRef(phoned(ALICE), CHAT), {
          status: "ENDED",
          endedAt: serverTimestamp(),
          members: [ALICE, BOB],
        }),
      );
    });

    it("refuses a stranger ending it, or anyone deleting a live message or the other's title", async () => {
      await joined();
      const sent = await send(phoned(ALICE), ALICE, DAY, "one");
      await assertFails(endChat(phoned(CAROL), CAROL, CHAT));
      await assertFails(deleteMessage(phoned(BOB), CHAT, sent));
      await assertFails(deleteDoc(titleRef(phoned(CAROL), ALICE, CHAT)));
      await assertFails(deleteDoc(titleRef(phoned(BOB), ALICE, CHAT)));
    });

    // Regressions for attacks that once worked.

    it("ORPHAN: an ended chat's id can't be made again to read what was left", async () => {
      const KEEP: TimeSettings = {
        lookBackSeconds: 0,
        viewSeconds: 0,
        maxVolleys: 0,
      };
      await joined(KEEP);
      await send(phoned(ALICE), ALICE, KEEP, "alice secret");
      await send(phoned(BOB), BOB, KEEP, "bob reply");
      await assertFails(
        updateDoc(chatRef(phoned(BOB), CHAT), { status: "ENDED" }),
      );
      await assertSucceeds(endChat(phoned(BOB), BOB, CHAT));
      await assertFails(deleteDoc(chatRef(phoned(BOB), CHAT)));
      await assertFails(createChat(phoned(CAROL), CAROL, CHAT, "loot", KEEP));
      await assertFails(getDocs(liveMessages(phoned(CAROL), CHAT, 0, 2_000)));
      await assertFails(getDocs(liveMessages(phoned(ALICE), CHAT, 0, 2_000)));
    });

    it("DROP: a dropped message the sender didn't delete stays out of reach after the end", async () => {
      const ONE: TimeSettings = {
        lookBackSeconds: 0,
        viewSeconds: 0,
        maxVolleys: 1,
      };
      await joined(ONE);
      await send(phoned(ALICE), ALICE, ONE, "alice first");
      await send(phoned(BOB), BOB, ONE, "bob drops it but does not delete");
      await endChat(phoned(ALICE), ALICE, CHAT);
      await assertFails(createChat(phoned(CAROL), CAROL, CHAT, "loot", ONE));
      await assertFails(getDocs(liveMessages(phoned(CAROL), CHAT, 0, 2_000)));
    });
  });
});
