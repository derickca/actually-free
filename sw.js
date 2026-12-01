// Actually Free service worker — build 202612010054
const CACHE = "actually-free-202612010054";
const PRECACHE = [
  "/", "/suggest", "/what-is-free", "/about", "/help", "/manifest.webmanifest",
  "/assets/styles.css", "/assets/app.js", "/assets/config.js",
  "/assets/icon-192.png", "/assets/icon-512.png"
];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== self.location.origin) return;
  // The operator door is fenced from this cache by
  // construction (issues #55 and #70): the worker never
  // answers for it and never stores its answers.
  if (u.pathname.startsWith("/operator/")) return;
  e.respondWith(
    caches.match(e.request).then((hit) => {
      if (hit) return hit;
      return fetch(e.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      }).catch(() => caches.match("/"));
    })
  );
});
