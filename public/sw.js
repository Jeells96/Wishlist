// Wishlist service worker: shows push notifications and keeps a small offline
// fallback. Network-first everywhere, so nobody is ever stuck on stale files.
const CACHE = "wishlist-shell-v2";
const SHELL = ["/", "/index.html", "/styles.css", "/app.js", "/pwa.js", "/icons/icon-192.png", "/icons/badge-96.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  // Only same-origin GETs for the app itself; never touch the API or Firebase.
  if (req.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  event.respondWith((async () => {
    try {
      const fresh = await fetch(req);
      if (fresh.ok && SHELL.includes(url.pathname)) {
        const copy = fresh.clone();
        caches.open(CACHE).then((c) => c.put(url.pathname, copy)).catch(() => {});
      }
      return fresh;
    } catch (e) {
      const cached = await caches.match(url.pathname) || (req.mode === "navigate" ? await caches.match("/index.html") : null);
      if (cached) return cached;
      throw e;
    }
  })());
});

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: "Wishlist", body: event.data && event.data.text() }; }
  const title = data.title || "Wishlist";
  event.waitUntil(Promise.all([
    setBadge(data.badge),
    tellClients({ type: "log-changed" }),
    self.registration.showNotification(title, {
    body: data.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    tag: data.tag,                 // newer updates about the same list replace older ones
    renotify: !!data.tag,
    data: { url: data.url || "/", id: data.id, d: data.d }
  })]));
});

// App icon badge = unread notifications in the person's log.
async function setBadge(n) {
  if (typeof n !== "number" || !self.navigator || !("setAppBadge" in self.navigator)) return;
  try { if (n > 0) await self.navigator.setAppBadge(n); else await self.navigator.clearAppBadge(); } catch {}
}
async function tellClients(msg) {
  const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  wins.forEach((w) => w.postMessage(msg));
}
// Opening a notification marks it read in the log and updates the badge.
async function markRead(data) {
  if (!data || !data.id || !data.d) return;
  try {
    const res = await fetch("/api/read", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId: data.d, ids: [data.id] })
    });
    const { unread } = await res.json();
    await setBadge(unread);
    await tellClients({ type: "log-changed" });
  } catch {}
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil(Promise.all([markRead(event.notification.data), (async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === self.location.origin) {
        await w.focus();
        if ("navigate" in w) { try { await w.navigate(target); } catch {} }
        return;
      }
    }
    await self.clients.openWindow(target);
  })()]));
});
