import { type FirebaseApp, getApps, initializeApp } from "firebase/app";
import { type Auth, connectAuthEmulator, getAuth } from "firebase/auth";
import {
  connectFirestoreEmulator,
  type Firestore,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
} from "firebase/firestore";
import { getMessaging, type Messaging } from "firebase/messaging";

/**
 * The Firebase web config. Public by design: security lives in the rules.
 * Blank until the real project exists, which keeps sign-in and every backend
 * call switched off while the pages stay browsable; paste the project's web
 * app config here to turn them on.
 */
export const firebaseConfig = {
  apiKey: "AIzaSyD3GDPbkJN0BZZU91B3DeNOk303Bjk-IbM",
  authDomain: "volley-hafa.firebaseapp.com",
  projectId: "volley-hafa",
  storageBucket: "volley-hafa.firebasestorage.app",
  messagingSenderId: "736475995295",
  appId: "1:736475995295:web:5be30a33bd254e363b56aa",
};

/**
 * The Web Push certificate's public key (Project settings > Cloud Messaging).
 * Blank hides notifications entirely, like the blank config above.
 */
export const VAPID_KEY =
  "BOL8_nz2yIvScWCvjQnXQ-1X-KfhVlg4juvVgxJYlKXb1-YwyNq9TYVsV6nHZY_p0wvpbbj_VALvMumrs5kjtR8";

/** The emulators' project; any `demo-` id runs without a real project. */
export const EMULATOR_PROJECT = "demo-volley";

const emulatorConfig = {
  apiKey: "demo-api-key",
  authDomain: `${EMULATOR_PROJECT}.firebaseapp.com`,
  projectId: EMULATOR_PROJECT,
  messagingSenderId: "0",
  appId: "demo-app",
};

/**
 * Whether this build talks to the local emulators. Only ever in dev: Vite
 * folds `import.meta.env.DEV` to `false` in a build, so the emulator branches
 * vanish from production.
 */
export function usingEmulators(): boolean {
  return import.meta.env.DEV && import.meta.env.VITE_EMULATORS === "1";
}

/**
 * The VAPID key notifications use, or blank when they are off. The emulators
 * get a stand-in so the controls can be tried; FCM itself has no emulator, so
 * turning them on there fails as it would offline.
 */
export function vapidKey(): string {
  return usingEmulators() ? "demo-vapid-key" : VAPID_KEY;
}

/** Whether there is a backend to talk to: the emulators, or a pasted config. */
export function configured(): boolean {
  return usingEmulators() || firebaseConfig.appId !== "";
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;

function app(): FirebaseApp {
  if (!configured()) {
    throw new Error("volley has no Firebase config yet");
  }
  cachedApp ??=
    getApps()[0] ??
    initializeApp(usingEmulators() ? emulatorConfig : firebaseConfig);
  return cachedApp;
}

/** The Auth instance, on the emulator when emulated. */
export function auth(): Auth {
  if (cachedAuth) return cachedAuth;
  cachedAuth = getAuth(app());
  // The Auth emulator skips reCAPTCHA and texts nothing, which is what lets
  // the phone door be driven by a test.
  if (import.meta.env.DEV && import.meta.env.VITE_EMULATORS === "1") {
    connectAuthEmulator(cachedAuth, "http://127.0.0.1:9099", {
      disableWarnings: true,
    });
  } else if (import.meta.env.DEV) {
    // Phone auth's reCAPTCHA refuses localhost, so a dev server against the
    // real project skips it; only the console's test phone numbers then work.
    // `import.meta.env.DEV` is false in a build, which drops this branch.
    cachedAuth.settings.appVerificationDisabledForTesting = true;
  }
  return cachedAuth;
}

/** The Firestore instance, on the emulator when emulated. */
export function db(): Firestore {
  if (cachedDb) return cachedDb;
  try {
    // Memory only: messages are meant to disappear, so none are written to the
    // device's disk where they would outlive their expiry.
    cachedDb = initializeFirestore(app(), { localCache: memoryLocalCache() });
  } catch (error) {
    // Already initialized, e.g. HMR reusing the app instance.
    console.warn("firestore: reusing existing instance", error);
    cachedDb = getFirestore(app());
  }
  if (import.meta.env.DEV && import.meta.env.VITE_EMULATORS === "1") {
    connectFirestoreEmulator(cachedDb, "127.0.0.1", 8080);
  }
  return cachedDb;
}

/** The Cloud Messaging instance push tokens come from. */
export function messaging(): Messaging {
  return getMessaging(app());
}

/** The `code` every Firebase error carries, or an empty string. */
export function errorCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code: unknown }).code)
    : "";
}
