// JewelCRM service worker: keeps the showroom usable offline.
// Static assets are cache-first; the showroom page and its data are network-first with the
// last good copy as fallback; every other page falls back to /offline.html.
const CACHE = "jewelcrm-v1";
const SHELL = ["/offline.html", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png"];
const OFFLINE_READS = ["/showroom", "/api/visits"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// On sign-out, drop cached showroom data but keep the app shell.
self.addEventListener("message", (event) => {
  if (event.data !== "clear-data") return;
  caches.open(CACHE).then((c) =>
    c.keys().then((keys) => Promise.all(keys.filter((k) => OFFLINE_READS.some((p) => new URL(k.url).pathname.startsWith(p))).map((k) => c.delete(k))))
  );
});

const put = (req, res) => {
  const copy = res.clone();
  caches.open(CACHE).then((c) => c.put(req, copy));
  return res;
};

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => (res.ok ? put(req, res) : res))));
    return;
  }

  const keepCopy = OFFLINE_READS.some((p) => url.pathname === p || url.pathname.startsWith(`${p}?`));
  if (keepCopy) {
    event.respondWith(
      fetch(req)
        .then((res) => (res.ok ? put(req, res) : res))
        .catch(async () => (await caches.match(req)) || (req.mode === "navigate" ? caches.match("/offline.html") : Response.error()))
    );
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(() => caches.match("/offline.html")));
  }
});
