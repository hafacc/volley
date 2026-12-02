import type { Firestore } from "firebase-admin/firestore";

/** The parts of a chat document a notification decision reads. */
export interface ChatFields {
  /** The creator, then the joiner. */
  members?: string[];
  /** Where the chat is in its life. */
  status?: string;
  /** Who sent the latest message. */
  lastSenderUid?: string | null;
  /** How many messages have ever been sent. */
  lastSeq?: number;
  /** A pending settings change. */
  proposal?: { byUid?: string } | null;
}

/**
 * What a push carries, as strings because FCM data is a string map. Never a
 * message's text: messages are meant to disappear, and a lock screen keeps
 * whatever it was shown.
 */
export interface PushPayload {
  /** The chat, which is also the tag that collapses pushes per chat. */
  chatId: string;
  /** The recipient's own private name for the chat. */
  title: string;
  /** What happened. */
  body: string;
}

/** Sends a push to device tokens and reports which tokens are no longer valid. */
export interface Sender {
  /** Send one payload to at most 500 tokens; resolves to the tokens FCM rejected for good. */
  send(tokens: string[], payload: PushPayload): Promise<string[]>;
}

/** Most tokens one FCM multicast takes. */
const MULTICAST_LIMIT = 500;

/** The least time between two pushes of a new settings request to one member about one chat. */
export const PROPOSAL_PUSH_GAP_MILLIS = 60_000;

const PROPOSAL_BODY = "Wants to change the settings";
const COUNTER_BODY = "Suggested different settings";

/** Why a member is pushed: their turn, a new settings request, or a counter to their own request. */
export type PushKind = "turn" | "proposal" | "counter";

/** Who to notify about a chat change, and what to say, or null for nobody. */
export function decide(
  before: ChatFields,
  after: ChatFields,
): { recipientUid: string; body: string; kind: PushKind } | null {
  const members = after.members ?? [];
  const other = (uid: string | null | undefined) =>
    members.find((member) => member !== uid) ?? null;
  const proposer = after.proposal?.byUid;
  const previousProposer = before.proposal?.byUid;
  if (after.status !== "JOINED" || members.length !== 2) {
    return null;
  } else if ((after.lastSeq ?? 0) > (before.lastSeq ?? 0)) {
    const recipientUid = other(after.lastSenderUid);
    return recipientUid === null
      ? null
      : { recipientUid, body: "Your turn", kind: "turn" };
  } else if (after.proposal && proposer !== previousProposer) {
    // A new request, or a counter that now waits on the other member. A
    // proposer revising their own request keeps `byUid` and says nothing.
    const recipientUid = other(proposer);
    return recipientUid === null
      ? null
      : before.proposal
        ? { recipientUid, body: COUNTER_BODY, kind: "counter" }
        : { recipientUid, body: PROPOSAL_BODY, kind: "proposal" };
  } else {
    return null;
  }
}

/**
 * Notify the member a chat change is waiting on, on every device they turned
 * notifications on for, titled with their own name for the chat. Tokens go
 * out in multicasts of 500, a failed multicast doesn't stop the rest, and
 * tokens the sender reports as dead are deleted. A new settings request is
 * skipped if one went to the same member about the same chat within the last
 * minute (`users/{uid}/pushes/{chatId}`, which no client can reach). A turn
 * or a counter always goes: the chat then waits on its recipient, and a
 * counter only answers the recipient's own request. Returns the payload
 * sent, or null.
 */
export async function notifyChange(
  database: Firestore,
  sender: Sender,
  chatId: string,
  before: ChatFields,
  after: ChatFields,
  nowMillis: number = Date.now(),
): Promise<PushPayload | null> {
  const decision = decide(before, after);
  if (decision === null) {
    return null;
  } else {
    const user = database.collection("users").doc(decision.recipientUid);
    const record = user.collection("pushes").doc(chatId);
    const [titleSnapshot, devices, recordSnapshot] = await Promise.all([
      user.collection("chats").doc(chatId).get(),
      user.collection("devices").get(),
      record.get(),
    ]);
    const lastProposalPush = Number(recordSnapshot.get("proposalAt") ?? 0);
    const tokens = devices.docs.map((device) => device.id);
    if (tokens.length === 0) {
      return null;
    } else if (
      decision.kind === "proposal" &&
      nowMillis - lastProposalPush < PROPOSAL_PUSH_GAP_MILLIS
    ) {
      return null;
    } else {
      const payload: PushPayload = {
        chatId,
        title: String(titleSnapshot.get("title") ?? "volley"),
        body: decision.body,
      };
      if (decision.kind === "proposal") {
        await record.set({ proposalAt: nowMillis }, { merge: true });
      }
      const invalid: string[] = [];
      for (let start = 0; start < tokens.length; start += MULTICAST_LIMIT) {
        try {
          invalid.push(
            ...(await sender.send(
              tokens.slice(start, start + MULTICAST_LIMIT),
              payload,
            )),
          );
        } catch (error) {
          console.error("push", chatId, error);
        }
      }
      await Promise.all(
        invalid.map((token) => user.collection("devices").doc(token).delete()),
      );
      return payload;
    }
  }
}
