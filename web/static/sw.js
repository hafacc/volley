// volley's service worker. It only handles pushes: every push shows a
// notification, because Safari revokes push permission from a site whose
// worker receives one without showing anything. A push carries the chat id,
// the recipient's own name for the chat and a status line, never message
// text. Pushes for the same chat replace each other (`tag`).

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    // FCM puts the message's data map under `data`; a bare map is read too,
    // so a change in that wrapping still shows the right chat.
    const body = event.data?.json() ?? {};
    data = body.data ?? body;
  } catch {
    data = {};
  }
  const chatId = typeof data.chatId === "string" ? data.chatId : "";
  const scope = self.registration.scope;
  event.waitUntil(
    self.registration.showNotification(data.title || "volley", {
      body: data.body || "Something is waiting for you.",
      tag: chatId || "volley",
      renotify: true,
      icon: new URL("icon-192.png", scope).href,
      // Android's status bar keeps only this image's alpha; without it,
      // Chrome draws a stock glyph there.
      badge: new URL("badge-96.png", scope).href,
      data: { url: new URL(chatId ? `chat/#${chatId}` : "", scope).href },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? self.registration.scope;
  event.waitUntil(
    (async () => {
      // Only a window this worker controls can be navigated; any other, or a
      // navigation the browser refuses, gets a new window instead.
      const windows = await self.clients.matchAll({ type: "window" });
      const open = windows.find((client) =>
        client.url.startsWith(self.registration.scope),
      );
      try {
        if (!open) throw new Error("no window to reuse");
        await open.focus();
        await open.navigate(url);
      } catch {
        await self.clients.openWindow(url);
      }
    })(),
  );
});
