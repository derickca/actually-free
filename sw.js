// Actually Free service worker — build 202612270253
const CACHE = "actually-free-202612270253";
const PRECACHE = [
  "/", "/suggest", "/what-is-free", "/about", "/help", "/terms", "/manifest.webmanifest",
  "/assets/styles.css?v=18630f2201", "/assets/app.js?v=2e93b2151b", "/assets/config.js?v=226c03686e",
  "/assets/icon-192.png", "/assets/icon-512.png", "/assets/flag-ca.svg"
];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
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
  e.respondWith(
    caches.match(e.request).then((hit) => {
      if (hit) return hit;
      return fetch(e.request, e.request.mode === "navigate" ? {} : { cache: "no-cache" }).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      }).catch(() => caches.match("/"));
    })
  );
});
