import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";
import { APP_ORIGIN } from "./emulators.ts";

// One worker: every check shares one emulator, which keeps its data while up.
export default defineConfig({
  testDir: "app",
  testMatch: "*.e2e.ts",
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  outputDir: "../node_modules/.cache/volley-e2e",
  use: {
    channel: "chrome",
    viewport: { width: 430, height: 932 },
    trace: "retain-on-failure",
    baseURL: APP_ORIGIN,
  },
  globalSetup: fileURLToPath(new URL("emulated.ts", import.meta.url)),
  webServer: {
    command: "bun dev:emulated",
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    url: APP_ORIGIN,
    reuseExistingServer: true,
    timeout: 180_000,
    // Interrupted the way Ctrl-C does it, or `emulators:exec` dies without
    // stopping the Firestore emulator, which then holds 8080.
    gracefulShutdown: { signal: "SIGINT", timeout: 15_000 },
  },
});
