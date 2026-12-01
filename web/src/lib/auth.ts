import {
  type ConfirmationResult,
  signOut as firebaseSignOut,
  RecaptchaVerifier,
  signInWithPhoneNumber,
} from "firebase/auth";
import { auth } from "./firebase";
import { turnOffPush } from "./push.svelte";

/**
 * Firebase's invisible reCAPTCHA for one sign-in form: made on first use,
 * reused while it works, and cleared after a failure (an expired or used-up
 * challenge can't be retried) or when the form goes away. Each new widget gets
 * a fresh child of `host`, since one element can't hold two.
 */
export class PhoneVerifier {
  private verifier: RecaptchaVerifier | null = null;
  private slot: HTMLElement | null = null;

  /** Make a verifier that renders into `host`. */
  constructor(private readonly host: HTMLElement) {}

  /** The current verifier, making one if there is none. */
  current(): RecaptchaVerifier {
    if (this.verifier === null) {
      this.slot = this.host.ownerDocument.createElement("div");
      this.host.appendChild(this.slot);
      this.verifier = new RecaptchaVerifier(auth(), this.slot, {
        size: "invisible",
        // A challenge that expires unused fails the next send, which clears it.
        "expired-callback": () => this.clear(),
      });
    }
    return this.verifier;
  }

  /** Drop the widget, so the next send renders a fresh one. */
  clear(): void {
    this.verifier?.clear();
    this.slot?.remove();
    this.verifier = null;
    this.slot = null;
  }
}

/** Text a sign-in code to a number, clearing the verifier if it fails. */
export async function sendPhoneCode(
  phone: string,
  verifier: PhoneVerifier,
): Promise<ConfirmationResult> {
  try {
    return await signInWithPhoneNumber(auth(), phone, verifier.current());
  } catch (error) {
    verifier.clear();
    throw error;
  }
}

/** Finish signing in with the texted code. */
export async function confirmPhoneCode(
  pending: ConfirmationResult,
  code: string,
): Promise<void> {
  await pending.confirm(code);
}

/** How long signing out waits to forget the push token before going anyway. */
const FORGET_TOKEN_MILLIS = 2_000;

/**
 * Sign out of this device, first forgetting its push token. Offline that
 * write can't finish, so it gets two seconds and sign-out goes ahead either
 * way; the function drops a token FCM later reports dead.
 */
export async function signOut(): Promise<void> {
  const uid = auth().currentUser?.uid;
  if (uid) {
    await Promise.race([
      turnOffPush(uid).catch((error) => console.warn("forget token", error)),
      new Promise((resolve) => setTimeout(resolve, FORGET_TOKEN_MILLIS)),
    ]);
  }
  await firebaseSignOut(auth());
}
