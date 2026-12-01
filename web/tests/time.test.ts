import { describe, expect, it } from "bun:test";
import { Timestamp } from "firebase/firestore";
import {
  dueAt,
  FOREVER,
  openedExpiry,
  provisionalExpiry,
} from "../src/lib/expiry";
import { idFromHash } from "../src/lib/links";
import {
  countdown,
  DEFAULT_SETTINGS,
  describeSettings,
  formatPhone,
  optionLabel,
  phoneNumber,
  shortSetting,
} from "../src/lib/settings";
import {
  canSend,
  compareChats,
  missedMessages,
  statusLine,
  turnSide,
} from "../src/lib/status";
import type { Chat } from "../src/lib/types";
import { droppedBy } from "../src/lib/writes";

const SENT = new Timestamp(1_800_000_000, 123_456_000);

describe("dueAt", () => {
  it("never expires with both settings off", () => {
    const due = dueAt({
      sentAt: SENT,
      openedAt: SENT,
      lookBackSeconds: 0,
      viewSeconds: 0,
    });
    expect(due.isEqual(FOREVER)).toBe(true);
  });

  it("adds look-back to the send time, keeping nanoseconds", () => {
    const due = dueAt({
      sentAt: SENT,
      openedAt: null,
      lookBackSeconds: 3600,
      viewSeconds: 10,
    });
    expect(
      due.isEqual(new Timestamp(SENT.seconds + 3600, SENT.nanoseconds)),
    ).toBe(true);
  });

  it("takes the earlier of look-back and time to view", () => {
    const opened = new Timestamp(SENT.seconds + 100, 5);
    expect(
      dueAt({
        sentAt: SENT,
        openedAt: opened,
        lookBackSeconds: 3600,
        viewSeconds: 10,
      }).isEqual(new Timestamp(opened.seconds + 10, 5)),
    ).toBe(true);
    expect(
      dueAt({
        sentAt: SENT,
        openedAt: opened,
        lookBackSeconds: 3600,
        viewSeconds: 3600,
      }).isEqual(new Timestamp(SENT.seconds + 3600, SENT.nanoseconds)),
    ).toBe(true);
  });

  it("matches the rules' forever", () => {
    expect(FOREVER.toDate().toISOString()).toBe("9999-12-31T00:00:00.000Z");
  });
});

describe("provisionalExpiry", () => {
  it("is forever with look-back off, and three quarters of it otherwise", () => {
    expect(provisionalExpiry(0, 0).isEqual(FOREVER)).toBe(true);
    expect(provisionalExpiry(3600, 1_000_000).toMillis()).toBe(
      1_000_000 + 2_700_000,
    );
  });
});

describe("openedExpiry", () => {
  it("is three quarters of the time to view from now", () => {
    const now = SENT.toMillis() + 1_000;
    const message = { sentAt: SENT, lookBackSeconds: 0, viewSeconds: 60 };
    expect(openedExpiry(message, now).toMillis()).toBe(now + 45_000);
  });

  it("is the look-back's end when that comes first", () => {
    const message = { sentAt: SENT, lookBackSeconds: 3600, viewSeconds: 3600 };
    const now = SENT.toMillis() + 3_000_000;
    expect(
      openedExpiry(message, now).isEqual(dueAt({ ...message, openedAt: null })),
    ).toBe(true);
  });
});

describe("settings text", () => {
  it("describes settings and countdowns", () => {
    expect(
      describeSettings({ lookBackSeconds: 0, viewSeconds: 10, maxVolleys: 1 }),
    ).toBe(
      "Messages stay in history forever; 10 seconds to read once opened; only the latest message is kept.",
    );
    expect(shortSetting("maxVolleys", 5)).toBe("Latest 5 kept");
    expect(shortSetting("lookBackSeconds", 604800)).toBe("1 week history");
    expect(shortSetting("viewSeconds", 0)).toBe("No read limit");
    expect(shortSetting("lookBackSeconds", 0)).toBe("History forever");
    expect(shortSetting("maxVolleys", 0)).toBe("All messages kept");
    expect(optionLabel("lookBackSeconds", 0)).toBe("Forever");
    expect(optionLabel("maxVolleys", 0)).toBe("All");
    expect(optionLabel("viewSeconds", 0)).toBe("No limit");
    expect(DEFAULT_SETTINGS).toEqual({
      lookBackSeconds: 604800,
      viewSeconds: 0,
      maxVolleys: 5,
    });
    expect(countdown(9.2)).toBe("10s");
    expect(countdown(245)).toBe("4m 05s");
    expect(countdown(3 * 3600 + 120)).toBe("3h 02m");
    expect(countdown(200_000)).toBe("2d");
  });

  it("turns a +1 number typed in any format into E.164", () => {
    expect(phoneNumber("(202) 555-0123")).toBe("+12025550123");
  });

  it("formats a +1 number as it is typed", () => {
    expect(formatPhone("2025550123")).toBe("(202) 555-0123");
    expect(formatPhone("2025")).toBe("(202) 5");
    expect(formatPhone("202")).toBe("202");
    expect(formatPhone("(202) 555-01")).toBe("(202) 555-01");
    expect(formatPhone("12025550123")).toBe("12025550123");
  });
});

describe("links", () => {
  it("reads a chat id from a fragment", () => {
    expect(idFromHash("#abcdefghij0123456789")).toBe("abcdefghij0123456789");
    expect(idFromHash("#short")).toBeNull();
    expect(idFromHash("")).toBeNull();
  });
});

describe("turns", () => {
  const chat = {
    status: "JOINED",
    proposal: null,
    lastSenderUid: "alice",
    lastSeq: 1,
    unseen: {},
  } as unknown as Chat;

  it("blocks the last sender and any pending proposal", () => {
    expect(canSend(chat, "alice")).toBe(false);
    expect(canSend(chat, "bob")).toBe(true);
    const paused = {
      ...chat,
      proposal: {
        byUid: "alice",
        lookBackSeconds: 0,
        viewSeconds: 0,
        maxVolleys: 0,
        at: null,
      },
    };
    expect(canSend(paused, "bob")).toBe(false);
    expect(statusLine(paused, "bob", 0)).toBe(
      "They want to change the settings",
    );
    expect(statusLine(chat, "bob", 0)).toBe("Your turn");
    expect(turnSide(chat, "bob")).toBe("mine");
    expect(turnSide(chat, "alice")).toBe("theirs");
    expect(turnSide(paused, "alice")).toBe("held");
  });
});

describe("droppedBy", () => {
  it("names the messages a send pushes past their limit", () => {
    const held = [
      { id: "a", dropsAtSeq: 3 },
      { id: "b", dropsAtSeq: 4 },
      { id: "c", dropsAtSeq: Number.MAX_SAFE_INTEGER },
    ];
    expect(droppedBy(held, 3)).toEqual(["a"]);
    expect(droppedBy(held, 4)).toEqual(["a", "b"]);
  });
});

describe("unseen messages", () => {
  const HOUR = 3600;
  const sentMillis = SENT.toMillis();
  function waiting(lookBackSeconds: number, lastSeq = 1): Chat {
    return {
      id: "chat",
      status: "JOINED",
      proposal: null,
      lastSenderUid: "alice",
      lastMessageId: "sent",
      lastSentAt: SENT,
      lastSeq,
      unseen: {
        sent: {
          seq: 1,
          senderUid: "alice",
          sentAt: SENT,
          lookBackSeconds,
          dropsAtSeq: 2,
        },
      },
      seen: null,
    } as unknown as Chat;
  }

  it("shows the recipient it's unread and how long is left to see it", () => {
    expect(statusLine(waiting(3 * HOUR), "bob", sentMillis)).toBe(
      "Your turn · Unread · gone in 3h",
    );
    expect(statusLine(waiting(3 * HOUR), "alice", sentMillis)).toBe(
      "Waiting for their reply",
    );
    expect(statusLine(waiting(0), "bob", sentMillis)).toBe(
      "Your turn · Unread",
    );
  });

  it("counts it missed once its look-back passes or it drops", () => {
    const later = sentMillis + 3 * HOUR * 1000;
    expect(missedMessages(waiting(3 * HOUR), later - 1)).toEqual([]);
    expect(missedMessages(waiting(3 * HOUR), later).map((m) => m.id)).toEqual([
      "sent",
    ]);
    expect(missedMessages(waiting(0, 2), sentMillis)).toHaveLength(1);
    expect(statusLine(waiting(3 * HOUR), "bob", later)).toBe(
      "Your turn · Missed a message",
    );
    expect(statusLine(waiting(3 * HOUR), "alice", later)).toBe(
      "Waiting for their reply · They missed your message",
    );
  });
});

describe("compareChats", () => {
  const sentMillis = SENT.toMillis();
  const at = (minutesAgo: number) =>
    Timestamp.fromMillis(sentMillis - minutesAgo * 60_000);
  function chat(id: string, fields: Partial<Chat>): Chat {
    return {
      id,
      status: "JOINED",
      proposal: null,
      lastSenderUid: "alice",
      lastMessageId: `${id}-message`,
      lastSentAt: at(10),
      lastSeq: 1,
      unseen: {},
      seen: null,
      createdAt: at(100),
      joinedAt: at(90),
      ...fields,
    } as Chat;
  }
  const unseen = (id: string, lookBackSeconds: number, dropsAtSeq = 99) => ({
    [`${id}-message`]: {
      seq: 1,
      senderUid: "alice",
      sentAt: at(10),
      lookBackSeconds,
      dropsAtSeq,
    },
  });

  const unreadSoon = chat("unreadSoon", { unseen: unseen("unreadSoon", 3600) });
  const unreadLater = chat("unreadLater", {
    unseen: unseen("unreadLater", 86400),
  });
  const unreadNever = chat("unreadNever", { unseen: unseen("unreadNever", 0) });
  const readSoon = chat("readSoon", {
    seen: {
      messageId: "readSoon-message",
      sentAt: at(10),
      openedAt: at(1),
      lookBackSeconds: 0,
      viewSeconds: 3600,
    },
  });
  const readNewest = chat("readNewest", { lastSentAt: at(2) });
  const missed = chat("missed", {
    lastSentAt: at(5),
    unseen: unseen("missed", 300),
  });
  const answer = chat("answer", {
    lastSenderUid: "bob",
    lastSentAt: at(20),
    proposal: {
      byUid: "alice",
      at: at(3),
      lookBackSeconds: 0,
      viewSeconds: 0,
      maxVolleys: 0,
    },
  });
  const theirsRecent = chat("theirsRecent", {
    lastSenderUid: "bob",
    lastSentAt: at(1),
  });
  const theirsOld = chat("theirsOld", {
    lastSenderUid: "bob",
    lastSentAt: at(30),
  });
  const myProposal = chat("myProposal", {
    proposal: {
      byUid: "bob",
      at: at(15),
      lookBackSeconds: 0,
      viewSeconds: 0,
      maxVolleys: 0,
    },
  });
  const inviteNew = chat("inviteNew", { status: "OPEN", createdAt: at(4) });
  const inviteOld = chat("inviteOld", { status: "OPEN", createdAt: at(400) });
  const ended = chat("ended", { status: "ENDED" });

  it("orders by turn, unread, time left, then recency", () => {
    const expected = [
      unreadSoon,
      unreadLater,
      unreadNever,
      readSoon,
      readNewest,
      missed,
      answer,
      theirsRecent,
      myProposal,
      theirsOld,
      inviteNew,
      inviteOld,
      ended,
    ];
    const shuffled = [...expected].reverse();
    const sorted = shuffled.sort((first, second) =>
      compareChats(first, second, "bob", sentMillis),
    );
    expect(sorted.map((entry) => entry.id)).toEqual(
      expected.map((entry) => entry.id),
    );
  });

  it("counts a missed message as read, and an answer as your turn", () => {
    expect(statusLine(missed, "bob", sentMillis)).toBe(
      "Your turn · Missed a message",
    );
    expect(statusLine(readSoon, "bob", sentMillis)).toBe(
      "Your turn · gone in 59m",
    );
    expect(statusLine(answer, "bob", sentMillis)).toBe(
      "They want to change the settings",
    );
  });
});
