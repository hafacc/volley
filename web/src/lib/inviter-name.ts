// The name this device last put on an invite, offered again on the next one.
// Storage can be missing or refuse (a private window), which only loses that.

const KEY = "volley:inviter-name";

/** The name this device last put on an invite, or blank. */
export function rememberedInviterName(): string {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

/** Remember the name put on an invite; a blank one forgets it. */
export function rememberInviterName(name: string): void {
  try {
    const trimmed = name.trim();
    if (trimmed === "") {
      localStorage.removeItem(KEY);
    } else {
      localStorage.setItem(KEY, trimmed);
    }
  } catch {
    // Not remembered; the next invite starts blank.
  }
}
