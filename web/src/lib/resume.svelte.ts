import { disableNetwork, enableNetwork } from "firebase/firestore";
import { db } from "./firebase";

/** How often Firestore has been reconnected, for queries that must be rebuilt after it. */
class Resumes {
  /** Reconnections so far; a query whose bounds hold a time reads it to be made afresh. */
  count = $state(0);
}

/** This page's reconnections. */
export const resumes = new Resumes();

/** How long the page must have been hidden before its return reconnects. */
const RECONNECT_AFTER_HIDDEN_MILLIS = 10_000;

/**
 * Reconnect Firestore when the page comes back after a while hidden, or out
 * of the back-forward cache. A phone that suspends a tab or Home Screen app
 * can leave its connection dead without any error, so listeners would wait
 * forever; turning the network off and on keeps every listener attached and
 * listens again. A listener re-listens with its old bounds, so a query with a
 * time floor reads `resumes.count` to be rebuilt. Returns a function that
 * stops watching.
 */
export function reconnectOnResume(): () => void {
  let hiddenAt: number | null = null;
  let running = false;
  const reconnect = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await disableNetwork(db());
      await enableNetwork(db());
      resumes.count += 1;
    } catch (error) {
      console.warn("reconnect", error);
    } finally {
      running = false;
    }
  };
  const onVisibility = (): void => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
    } else if (
      hiddenAt === null ||
      Date.now() - hiddenAt >= RECONNECT_AFTER_HIDDEN_MILLIS
    ) {
      hiddenAt = null;
      void reconnect();
    } else {
      hiddenAt = null;
    }
  };
  const onPageShow = (event: PageTransitionEvent): void => {
    if (event.persisted) void reconnect();
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pageshow", onPageShow);
  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pageshow", onPageShow);
  };
}
