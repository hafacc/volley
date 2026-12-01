import { BASE_PATH } from "./base";

/** The path of a chat's screen; the id rides in the fragment, never sent to a server. */
export function chatPath(chatId: string): string {
  return `${BASE_PATH}/chat/#${chatId}`;
}

/** The share link for a chat, as the creator sends it. */
export function shareUrl(origin: string, chatId: string): string {
  return `${origin}${BASE_PATH}/join/#${chatId}`;
}

/** The chat id a link's fragment carries, or null. */
export function idFromHash(hash: string): string | null {
  const id = hash.replace(/^#/, "");
  return /^[A-Za-z0-9]{20,}$/.test(id) ? id : null;
}
