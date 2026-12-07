/* GIFTS service worker — conservative PWA caching + push notifications.
 *
 * Strategy:
 *  - Navigation requests: network-first, fall back to the cached shell when offline.
 *  - Hashed build assets (/assets/*): cache-first (immutable by content hash).
 *  - Everything else (API, uploads): pass through untouched.
 *  - push: show the "想你了" notification the backend sent.
 *
 * Deliberately does NOT cache API responses: couple data must stay authoritative,
 * and a stale diary/mood entry is worse than an offline error.
 */
const CACHE_NAME = 'gifts-shell-v2';
const SHELL_URLS = ['/', '/index.html', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_URLS).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API traffic.
  if (url.pathname.startsWith('/api/')) return;

  // Hashed build output is immutable.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response && response.status === 200) {
              const copy = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return response;
          })
      )
    );
    return;
  }

  // Navigation: network-first so updates land immediately, cache as offline fallback.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(() => caches.match('/index.html').then((cached) => cached || Response.error()))
    );
  }
});

/* ─── Web Push（「想你了」） ───────────────────────────────────
 * 后端 /api/push/nudge 发出的 payload：
 *   { title, body, tag, url, sentAt }
 * 这里只负责弹出通知与点击聚焦，通知内容一律以 payload 为准，
 * 不回读接口（点通知时设备可能还没登录/没网）。
 */
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : '' };
  }

  const title = payload.title || 'GIFTS';
  const options = {
    body: payload.body || '想你了 💗',
    tag: payload.tag || 'gifts-nudge',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    // 同一条 tag 的旧通知被替换，避免收一串「想你了」堆在通知栏。
    renotify: true,
    data: { url: payload.url || '/' },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/';
  const absolute = new URL(target, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url === absolute && 'focus' in client) return client.focus();
      }
      // 已经开着应用（任意页面）就聚焦它，否则新开一个窗口。
      const reusable = clientList.find((client) => new URL(client.url).origin === self.location.origin);
      if (reusable && 'focus' in reusable) {
        if ('navigate' in reusable) reusable.navigate(absolute);
        return reusable.focus();
      }
      return self.clients.openWindow ? self.clients.openWindow(absolute) : undefined;
    })
  );
});