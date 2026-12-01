/**
 * Typed helpers for the Firebase emulators' REST APIs: reading Firestore past
 * the rules, and reading the codes the Auth emulator would have texted.
 */

/** Origin of the emulated dev server. */
export const APP_ORIGIN = process.env.VOLLEY_ORIGIN ?? "http://localhost:3001";
/** Firestore emulator origin. */
export const FIRESTORE_ORIGIN = "http://127.0.0.1:8080";
/** Auth emulator origin. */
export const AUTH_ORIGIN = "http://127.0.0.1:9099";
/** Project both the emulators and the emulated client run under. */
export const PROJECT = "demo-volley";

// The emulator accepts `Bearer owner` as an admin and skips the rules.
const ADMIN = { Authorization: "Bearer owner" };

const DOCUMENTS = `${FIRESTORE_ORIGIN}/v1/projects/${PROJECT}/databases/(default)/documents`;

/** Whether a document exists, read past the rules. */
export async function documentExists(path: string): Promise<boolean> {
  const response = await fetch(`${DOCUMENTS}/${path}`, { headers: ADMIN });
  if (response.status === 404) {
    return false;
  } else if (response.ok) {
    return true;
  } else {
    throw new Error(`read ${path}: ${response.status}`);
  }
}

/** How many documents a collection holds, read past the rules. */
export async function documentCount(path: string): Promise<number> {
  const response = await fetch(`${DOCUMENTS}/${path}?pageSize=300`, {
    headers: ADMIN,
  });
  if (!response.ok) {
    throw new Error(`list ${path}: ${response.status}`);
  } else {
    const page = (await response.json()) as { documents?: unknown[] };
    return page.documents?.length ?? 0;
  }
}

/** The last code the Auth emulator would have texted a number. */
export async function textedCode(number: string): Promise<string | undefined> {
  const response = await fetch(
    `${AUTH_ORIGIN}/emulator/v1/projects/${PROJECT}/verificationCodes`,
  );
  if (!response.ok) {
    throw new Error(`texted codes: ${response.status}`);
  } else {
    const { verificationCodes = [] } = (await response.json()) as {
      verificationCodes?: { phoneNumber: string; code: string }[];
    };
    return verificationCodes.findLast((sent) => sent.phoneNumber === number)
      ?.code;
  }
}

/** A document's fields in the REST API's typed form, read past the rules. */
export async function readFields(
  path: string,
): Promise<Record<string, { stringValue?: string }>> {
  const response = await fetch(`${DOCUMENTS}/${path}`, { headers: ADMIN });
  if (!response.ok) {
    throw new Error(`read ${path}: ${response.status}`);
  } else {
    const document = (await response.json()) as {
      fields?: Record<string, { stringValue?: string }>;
    };
    return document.fields ?? {};
  }
}

/** Overwrite timestamp fields, dotted paths included, past the rules. */
export async function setTimes(
  path: string,
  times: Record<string, Date>,
): Promise<void> {
  // A segment that isn't a plain identifier, such as an id starting with a
  // digit, has to be quoted in backticks.
  const mask = Object.keys(times)
    .map((fieldPath) =>
      fieldPath
        .split(".")
        .map((part) =>
          /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(part) ? part : `\`${part}\``,
        )
        .join("."),
    )
    .map(
      (fieldPath) => `updateMask.fieldPaths=${encodeURIComponent(fieldPath)}`,
    )
    .join("&");
  const fields: Record<string, unknown> = {};
  for (const [fieldPath, time] of Object.entries(times)) {
    const parts = fieldPath.split(".");
    let level = fields;
    for (const part of parts.slice(0, -1)) {
      const existing = level[part] as
        | { mapValue: { fields: Record<string, unknown> } }
        | undefined;
      const next = existing ?? { mapValue: { fields: {} } };
      level[part] = next;
      level = next.mapValue.fields;
    }
    level[parts.at(-1) ?? ""] = { timestampValue: time.toISOString() };
  }
  const response = await fetch(`${DOCUMENTS}/${path}?${mask}`, {
    method: "PATCH",
    headers: { ...ADMIN, "Content-Type": "application/json" },
    body: JSON.stringify({ fields }),
  });
  if (!response.ok) {
    throw new Error(
      `patch ${path}: ${response.status} ${await response.text()}`,
    );
  }
}

/**
 * Age the chat's latest message as if it was sent `hoursAgo` hours ago, on the
 * message and on its unseen record alike, with its look-back of an hour spent.
 */
export async function ageLatestMessage(
  chatId: string,
  hoursAgo: number,
): Promise<string> {
  const chat = await readFields(`chats/${chatId}`);
  const messageId = chat.lastMessageId?.stringValue ?? "";
  const sentAt = new Date(Date.now() - hoursAgo * 3_600_000);
  await setTimes(`chats/${chatId}/messages/${messageId}`, {
    sentAt,
    expiresAt: new Date(sentAt.getTime() + 3_600_000),
  });
  await setTimes(`chats/${chatId}`, { [`unseen.${messageId}.sentAt`]: sentAt });
  return messageId;
}

/** Delete a document past the rules, as the TTL policy would. */
export async function deleteDocument(path: string): Promise<void> {
  const response = await fetch(`${DOCUMENTS}/${path}`, {
    method: "DELETE",
    headers: ADMIN,
  });
  if (!response.ok) {
    throw new Error(`delete ${path}: ${response.status}`);
  }
}
