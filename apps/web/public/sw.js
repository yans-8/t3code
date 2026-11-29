// T3 Code's service worker: shows Needs you pushes from the server and opens the thread on tap.
// It caches nothing; the app registers it only when a device turns on push notifications.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

function readPayload(data) {
  if (!data) return {};
  try {
    const parsed = data.json();
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return { body: data.text() };
  }
}

self.addEventListener("push", (event) => {
  const payload = readPayload(event.data);
  const title = typeof payload.title === "string" && payload.title ? payload.title : "T3 Code";
  const tag = typeof payload.tag === "string" && payload.tag ? payload.tag : undefined;
  const url = typeof payload.url === "string" && payload.url.startsWith("/") ? payload.url : "/";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof payload.body === "string" ? payload.body : "",
      icon: "/icon-192x192.png",
      // The same thread replaces its earlier notification, and still alerts for the new wait.
      ...(tag === undefined ? {} : { tag, renotify: true }),
      data: { url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = event.notification.data && event.notification.data.url;
  const url = new URL(typeof path === "string" ? path : "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
      if (open) {
        await open.focus();
        // The open app navigates in place, keeping its connection; see startWebPushNavigation.
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Client.postMessage takes no target origin; the client is same-origin
        open.postMessage({ type: "t3:navigate", url });
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
