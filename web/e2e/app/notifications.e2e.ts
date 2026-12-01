import { expect, test } from "@playwright/test";
import { freshNumber, signIn } from "../fixtures.ts";

// FCM has no emulator, so these stop where a real push service would answer:
// the banner's states, dismissing it, and what each permission answer shows.

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

test("the banner offers notifications and can be put away", async ({
  browser,
}) => {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, freshNumber());
  const banner = page.getByTestId("notify-banner");
  await expect(banner).toContainText("Get notified when it's your turn");
  await expect(
    banner.getByRole("button", { name: "Turn on notifications" }),
  ).toBeVisible();

  await banner.getByRole("button", { name: "Dismiss" }).click();
  await expect(banner).toHaveCount(0);
  // Still reachable at the foot of the list, and remembered on reload.
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Chats", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("notify-banner")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Turn on notifications" }),
  ).toBeVisible();
});

test("turning on asks for permission and reports a failed registration", async ({
  browser,
}) => {
  const context = await browser.newContext();
  await context.grantPermissions(["notifications"]);
  const page = await context.newPage();
  // Keep the test off the real Firebase services FCM registration calls.
  await page.route(/^https:\/\/[^/]+\.googleapis\.com\//, (route) =>
    route.abort(),
  );
  await signIn(page, freshNumber());
  await page
    .getByTestId("notify-banner")
    .getByRole("button", { name: "Turn on notifications" })
    .click();
  // Granted, but there is no push service behind the emulators to register with.
  await expect(page.getByRole("alert")).toHaveText(
    "Notifications couldn't be turned on. Try again later.",
  );
});

test("an iPhone browser tab is told to add volley to the Home Screen", async ({
  browser,
}) => {
  const context = await browser.newContext({
    userAgent: IPHONE_SAFARI,
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await signIn(page, freshNumber());
  const banner = page.getByTestId("notify-banner");
  await expect(banner).toContainText("Add volley to your Home Screen");
  await banner.getByRole("button", { name: "How" }).click();
  await expect(banner).toContainText(
    "Add to Home Screen (under View More), and open",
  );
  await expect(
    banner.getByRole("button", { name: "Turn on notifications" }),
  ).toHaveCount(0);
});

test("the service worker shows a notification for every push, by chat", async ({
  browser,
}) => {
  const context = await browser.newContext();
  await context.grantPermissions(["notifications"]);
  const page = await context.newPage();
  await page.goto("/");
  const cdp = await context.newCDPSession(page);
  const registered = new Promise<string>((resolve) => {
    cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
      const ours = registrations.find((entry) =>
        entry.scopeURL.startsWith(new URL(page.url()).origin),
      );
      if (ours) resolve(ours.registrationId);
    });
  });
  await cdp.send("ServiceWorker.enable");
  await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
  });
  const registrationId = await registered;
  // Headless Chrome keeps no notifications to list, so the worker's own
  // calls are recorded instead.
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  await worker.evaluate(() => {
    const scope = self as unknown as {
      registration: ServiceWorkerRegistration;
      shown: unknown[];
    };
    scope.shown = [];
    const show = scope.registration.showNotification.bind(scope.registration);
    scope.registration.showNotification = (title, options) => {
      scope.shown.push({
        title,
        body: options?.body,
        tag: options?.tag,
        url: (options?.data as { url?: string } | undefined)?.url,
      });
      return show(title, options);
    };
  });
  const deliver = (data: string) =>
    cdp.send("ServiceWorker.deliverPushMessage", {
      origin: new URL(page.url()).origin,
      registrationId,
      data,
    });
  const shown = () =>
    worker.evaluate(() => (self as unknown as { shown: unknown[] }).shown);

  await deliver(
    JSON.stringify({
      data: {
        chatId: "chat123",
        title: "Taylor, book club",
        body: "Your turn",
      },
    }),
  );
  await expect.poll(shown).toEqual([
    {
      title: "Taylor, book club",
      body: "Your turn",
      tag: "chat123",
      url: `${new URL(page.url()).origin}/chat/#chat123`,
    },
  ]);

  // Even a push it can't read shows something.
  await deliver("not json");
  await expect
    .poll(async () => (await shown()).at(-1))
    .toEqual({
      title: "volley",
      body: "Something is waiting for you.",
      tag: "volley",
      url: `${new URL(page.url()).origin}/`,
    });
});
