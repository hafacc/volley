/**
 * The guard every check runs behind: nothing opens a page until the server
 * about to be driven is the emulated one.
 */

import { APP_ORIGIN, AUTH_ORIGIN, FIRESTORE_ORIGIN } from "./emulators.ts";

// The words `EmulatorBadge` draws, which only an emulated dev server renders.
const BADGE = "Emulated backend";

async function served(url: string): Promise<string | null> {
  try {
    const response = await fetch(url);
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}

/** Refuse to run unless the app and both emulators are the emulated ones. */
export default async function emulated(): Promise<void> {
  const home = await served(`${APP_ORIGIN}/`);
  if (!home?.includes(BADGE)) {
    throw new Error(
      `${APP_ORIGIN} is not the emulated app. Stop whatever is serving there and let this start \`bun dev:emulated\` itself.`,
    );
  }
  for (const [name, origin] of [
    ["Firestore", FIRESTORE_ORIGIN],
    ["Auth", AUTH_ORIGIN],
  ]) {
    if ((await served(`${origin}/`)) === null) {
      throw new Error(`The ${name} emulator is not answering on ${origin}.`);
    }
  }
}
