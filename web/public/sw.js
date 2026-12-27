// B1 and B2: wicket alerts, and an app that opens offline with the last scorecard.
//
// The shell is cached so the app starts without a network. The scorecard itself lives in
// localStorage, written by the Card panel, because it changes far more often than the shell.

const SHELL = 'krikbuzz-shell-v4';

/** Keep the page and the script, style and font files it names, from the very first visit. */
async function keepShell() {
  const cache = await caches.open(SHELL);
  await cache.addAll(['/', '/manifest.webmanifest', '/icon-192.png']);
  const page = await (await cache.match('/')).text();
  await cache.addAll([...new Set(page.match(/\/assets\/[^"']+/g) ?? [])]);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    keepShell().then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== SHELL).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Other sites are none of our business. Answering for them broke Google sign-in: its script
  // came back as our own page.
  if (url.origin !== self.location.origin) return;

  // The API and the socket must never be served from a cache: a stale score is a wrong score.
  if (url.pathname.startsWith('/api/') || url.pathname === '/ws') return;
  if (event.request.method !== 'GET') return;

  // Assets have a hash in the name, so a kept copy is always the right one.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(event.request).then(
        (hit) =>
          hit ??
          fetch(event.request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              void caches.open(SHELL).then((cache) => cache.put(event.request, copy));
            }
            return response;
          }),
      ),
    );
    return;
  }

  // Network first, so a reachable server always wins; the cache is the fallback.
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          void caches.open(SHELL).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((hit) => hit ?? caches.match('/'))),
  );
});

self.addEventListener('push', (event) => {
  let body = { title: 'Wicket!', body: 'A wicket has fallen.', url: '/live' };
  try {
    if (event.data) body = { ...body, ...event.data.json() };
  } catch {
    // A push with no readable payload still deserves a notification.
  }

  event.waitUntil(
    self.registration.showNotification(body.title, {
      body: body.body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: 'krikbuzz-wicket',
      data: { url: body.url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? '/live';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const window of windows) {
        if (window.url.includes(url) && 'focus' in window) return window.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
