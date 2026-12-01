import { onAuthStateChanged, type User } from "firebase/auth";
import { auth, configured } from "./firebase";

/** Who is signed in on this device, kept current from Firebase Auth. */
class Session {
  /** Whether Firebase has answered yet; until then `user` means nothing. */
  ready = $state(false);
  /** The signed-in user, if any. */
  user = $state.raw<User | null>(null);
}

/** The app's one session. */
export const session = new Session();

let started = false;

/** Start following Firebase Auth. Safe to call more than once. */
export function startSession(): void {
  if (started) return;
  started = true;
  if (!configured()) {
    session.ready = true;
  } else {
    onAuthStateChanged(auth(), (user) => {
      session.user = user;
      session.ready = true;
    });
  }
}
