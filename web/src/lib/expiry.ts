import { Timestamp } from "firebase/firestore";

/**
 * The expiry of a message that never expires: a real timestamp, so the TTL
 * policy accepts the field and `expiresAt > now` treats it like any other. The
 * rules' `forever()` is the same instant.
 */
export const FOREVER: Timestamp = new Timestamp(
  Date.UTC(9999, 11, 31) / 1000,
  0,
);

/** The times that decide when a message expires. */
export interface ExpiryInputs {
  /** When it was sent. */
  sentAt: Timestamp;
  /** When the recipient first opened it. */
  openedAt: Timestamp | null;
  /** Look-back copied from the chat at send, in seconds; 0 is off. */
  lookBackSeconds: number;
  /** Time to view copied from the chat at send, in seconds; 0 is off. */
  viewSeconds: number;
}

function plusSeconds(time: Timestamp, seconds: number): Timestamp {
  return new Timestamp(time.seconds + seconds, time.nanoseconds);
}

/**
 * The expiry a client writes at send, before the server's time is known:
 * three quarters of the look-back from the device clock. The rules accept the
 * later half of the look-back by the server's clock, so a device clock off by
 * up to a quarter of it either way still sends; settling then makes it exact.
 */
export function provisionalExpiry(
  lookBackSeconds: number,
  nowMillis: number,
): Timestamp {
  if (lookBackSeconds === 0) {
    return FOREVER;
  } else {
    return Timestamp.fromMillis(nowMillis + lookBackSeconds * 750);
  }
}

/**
 * The expiry a recipient writes with their first open of a message that has a
 * time to view: three quarters of it from the device clock, or the look-back's
 * end if that comes first. The rules accept from half the time to view after
 * the server's now up to the exact due time, so a device clock off by up to a
 * quarter of the time to view still opens (a refusal is retried with a fresh
 * clock); settling then makes it exact.
 */
export function openedExpiry(
  message: Pick<ExpiryInputs, "sentAt" | "lookBackSeconds" | "viewSeconds">,
  nowMillis: number,
): Timestamp {
  const byView = Timestamp.fromMillis(nowMillis + message.viewSeconds * 750);
  const byLookBack = dueAt({ ...message, openedAt: null });
  return byView.valueOf() < byLookBack.valueOf() ? byView : byLookBack;
}

/**
 * The exact expiry the stored times give: the earlier of look-back from
 * sending and time to view from opening. Mirrors `dueAt` in the rules, to the
 * nanosecond, since the rules compare for equality.
 */
export function dueAt(message: ExpiryInputs): Timestamp {
  const byLookBack =
    message.lookBackSeconds === 0
      ? FOREVER
      : plusSeconds(message.sentAt, message.lookBackSeconds);
  const byView =
    message.openedAt === null || message.viewSeconds === 0
      ? FOREVER
      : plusSeconds(message.openedAt, message.viewSeconds);
  // `valueOf` is a string that sorts in time order.
  return byView.valueOf() < byLookBack.valueOf() ? byView : byLookBack;
}
