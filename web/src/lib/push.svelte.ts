import { deleteToken, getToken, isSupported } from "firebase/messaging";
import { BASE_PATH } from "./base";
import { configured, db, messaging, vapidKey } from "./firebase";
import { removeDevice, saveDevice } from "./writes";

/**
 * Where notifications stand on this device: not offered, waiting on Add to
 * Home Screen (iPhone in a Safari tab), blocked in the browser, off, or on.
 */
export type PushStatus = "hidden" | "install" | "blocked" | "off" | "on";

/** This device's notification state, for the chat list's control. */
class Push {
  /** Where notifications stand. */
  status = $state<PushStatus>("hidden");
  /** Whether turning them on or off is under way. */
  busy = $state(false);
  /** Why the last attempt failed, in words, or empty. */
  failure = $state("");
  /** Whether the person closed the banner on this device. */
  dismissed = $state(readStored(DISMISSED_KEY) === "1");
}

const TOKEN_KEY = "volley.pushToken";
const DISMISSED_KEY = "volley.pushBannerDismissed";

// Browser storage can be missing or throw (private modes, blocked site data);
// losing it only means asking again.
function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string | null): void {
  try {
    if (value === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, value);
    }
  } catch {
    // Not kept; see `readStored`.
  }
}

/** This device's notification state. */
export const push = new Push();

/** Whether this is an iPhone or iPad, including iPadOS asking for desktop pages. */
export function isIos(): boolean {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

/**
 * Whether this is an iPhone or iPad browser tab rather than a Home Screen
 * app: iOS only lets an installed web app receive pushes.
 */
export function isIosBrowserTab(): boolean {
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true;
  return isIos() && !standalone;
}

/**
 * Which kind of iOS browser this is, for the Add to Home Screen steps:
 * Safari, another browser (which can add to the Home Screen too), or a
 * browser inside another app, which can't.
 */
export function iosBrowser(): "safari" | "other" | "in-app" {
  const agent = navigator.userAgent;
  // Apps showing pages in their own web view drop Safari's token; the
  // Google app keeps it but names itself.
  if (!agent.includes("Safari/") || /\bGSA\//.test(agent)) {
    return "in-app";
  } else if (/CriOS|FxiOS|EdgiOS|OPiOS/.test(agent)) {
    return "other";
  } else {
    return "safari";
  }
}

async function supported(): Promise<boolean> {
  return (
    "serviceWorker" in navigator &&
    "Notification" in window &&
    "PushManager" in window &&
    (await isSupported().catch(() => false))
  );
}

/** How long turning on waits for a push token before giving up. */
const TOKEN_TIMEOUT_MILLIS = 20_000;

/** Settle with `promise`, or reject once `millis` have passed without it. */
function withTimeout<T>(promise: Promise<T>, millis: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timed out after ${millis} ms`)),
      millis,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function currentToken(): Promise<string> {
  await navigator.serviceWorker.register(`${BASE_PATH}/sw.js`, {
    scope: `${BASE_PATH}/`,
  });
  // A first registration is still installing, and push can only subscribe
  // through an active worker.
  const registration = await navigator.serviceWorker.ready;
  return getToken(messaging(), {
    vapidKey: vapidKey(),
    serviceWorkerRegistration: registration,
  });
}

/**
 * Work out where notifications stand for this member on this device, and
 * when they are on, re-register the token in case the browser rotated it.
 */
export async function checkPush(uid: string): Promise<void> {
  if (!configured() || vapidKey() === "") {
    push.status = "hidden";
  } else if (isIosBrowserTab()) {
    push.status = "install";
  } else if (!(await supported())) {
    push.status = "hidden";
  } else if (Notification.permission === "denied") {
    push.status = "blocked";
  } else if (
    Notification.permission === "granted" &&
    readStored(TOKEN_KEY) !== null
  ) {
    push.status = "on";
    try {
      const stored = readStored(TOKEN_KEY);
      const token = await currentToken();
      if (stored !== null && stored !== token) {
        await removeDevice(db(), uid, stored);
      }
      await saveDevice(db(), uid, token);
      writeStored(TOKEN_KEY, token);
    } catch (error) {
      console.warn("refresh push token", error);
    }
  } else {
    push.status = "off";
  }
}

/** Ask for permission and register this device; call from a tap. */
export async function turnOnPush(uid: string): Promise<void> {
  push.busy = true;
  push.failure = "";
  try {
    const permission = await Notification.requestPermission();
    if (permission === "denied") {
      push.status = "blocked";
    } else if (permission !== "granted") {
      push.status = "off";
    } else {
      // In an installed iPhone app, Firebase's getToken can wait forever
      // after the push subscription succeeds, which left the button stuck.
      const token = await withTimeout(currentToken(), TOKEN_TIMEOUT_MILLIS);
      await saveDevice(db(), uid, token);
      writeStored(TOKEN_KEY, token);
      push.status = "on";
    }
  } catch (error) {
    console.warn("turn on notifications", error);
    push.failure = "Notifications couldn't be turned on. Try again later.";
    push.status = "off";
  } finally {
    push.busy = false;
  }
}

/** Stop notifying this device for this member. */
export async function turnOffPush(uid: string): Promise<void> {
  const token = readStored(TOKEN_KEY);
  writeStored(TOKEN_KEY, null);
  if (push.status === "on") push.status = "off";
  if (token !== null) {
    // Side by side: offline the record's delete never finishes, and the FCM
    // token is still worth dropping.
    await Promise.all([
      removeDevice(db(), uid, token).catch((error) =>
        console.warn("forget device", error),
      ),
      deleteToken(messaging()).catch((error) =>
        console.warn("delete push token", error),
      ),
    ]);
  }
}

/** Hide the notifications banner on this device. */
export function dismissPushBanner(): void {
  push.dismissed = true;
  writeStored(DISMISSED_KEY, "1");
}
