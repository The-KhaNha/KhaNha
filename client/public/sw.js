// Shows a push and opens the right page when it is tapped. Nothing else: no fetch handler and no cache, so this file
// can never pin an old app (CLAUDE.md §2c). The server sends { id, title, body, path } (server/src/domain/notifications.ts).
self.addEventListener('push', (event) => {
  let message;
  try {
    message = event.data ? event.data.json() : null;
  } catch {
    message = null;
  }
  if (!message || typeof message.title !== 'string') return;
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: typeof message.body === 'string' ? message.body : '',
      tag: message.id,
      data: { path: message.path },
      icon: '/icon-192.png',
    }),
  );
});

// Only an app path: a pushed "//evil.example" or "https://…" must never become a destination.
const safePath = (path) => (typeof path === 'string' && /^\/(?!\/)/.test(path) ? path : '/');

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(
    safePath(event.notification.data && event.notification.data.path),
    self.location.origin,
  );
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => new URL(w.url).origin === url.origin);
      // navigate() rejects on a window this worker does not control (one opened before it was registered): open one.
      if (open)
        return open
          .focus()
          .then((w) => (w || open).navigate(url.href))
          .catch(() => self.clients.openWindow(url.href));
      return self.clients.openWindow(url.href);
    }),
  );
});
