import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";
import { APP_ORIGIN } from "./emulators.ts";

const web = fileURLToPath(new URL("..", import.meta.url));

// The screenshot run: the emulated dev server for the app, plus a preview of
// the production build, which is the only place the unconfigured state shows.
export default defineConfig({
  testDir: ".",
  testMatch: "screens.ts",
  workers: 1,
  timeout: 300_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  outputDir: "../node_modules/.cache/volley-screens",
  use: { channel: "chrome", baseURL: APP_ORIGIN },
  globalSetup: fileURLToPath(new URL("emulated.ts", import.meta.url)),
  webServer: [
    {
      command: "bun dev:emulated",
      cwd: web,
      url: APP_ORIGIN,
      reuseExistingServer: true,
      timeout: 180_000,
      gracefulShutdown: { signal: "SIGINT", timeout: 15_000 },
    },
    {
      command: "vite preview --port 4520 --strictPort",
      cwd: web,
      url: "http://localhost:4520",
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
