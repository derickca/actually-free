// Actually Free service worker — build 202612280417
const CACHE = "actually-free-v2-202612280417";
const PRECACHE = [
  "/", "/suggest", "/what-is-free", "/about", "/help", "/terms", "/manifest.webmanifest",
  "/assets/styles.css?v=06a15686f2", "/assets/app.js?v=377338fa63", "/assets/config.js?v=226c03686e",
  "/assets/icon-192.png", "/assets/icon-512.png", "/assets/flag-ca.svg"
];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
// Caches from before v2 could hold a new page with old styles: pages
// opened from one load again, once. The form page is left alone.
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keys = (await caches.keys()).filter((k) => k !== CACHE);
    const old = keys.some((k) => /^actually-free-\d/.test(k));
    await Promise.all(keys.map((k) => caches.delete(k)));
    await self.clients.claim();
    if (!old) return;
    const open = await self.clients.matchAll({ type: "window" });
    open.filter((c) => !c.url.includes("/suggest"))
      .forEach((c) => c.navigate(c.url).catch(() => {}));
  })());
});
const save = (req, res) => {
  if (res.ok) {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req, copy));
  }
  return res;
};
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== self.location.origin) return;
  const page = e.request.mode === "navigate";
  if (page || u.pathname.startsWith("/data/")) {
    e.respondWith(
      fetch(e.request, page ? {} : { cache: "no-cache" })
        .then((res) => save(e.request, res))
        .catch(() => caches.match(e.request)
          .then((hit) => hit || (page ? caches.match("/") : Response.error())))
    );
    return;
  }
  e.respondWith(
    caches.match(e.request).then((hit) => hit ||
      fetch(e.request, { cache: "no-cache" }).then((res) => save(e.request, res)))
  );
});
