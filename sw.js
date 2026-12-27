// Only cache the explicit game shell. API traffic, private files and scores bypass the worker.
const prefix = "kuaidong:" + self.registration.scope + ":";
const cacheName = prefix + "45";
const files = [
  "index.html", "manifest.webmanifest", "css/style.css?v=45",
  ...["audio", "game", "song", "training", "leaderboard", "editor", "main"].map(name => "js/" + name + ".js?v=45"),
  ...["excite", "happy", "idle", "sad"].map(name => "img/lycaon-" + name + ".svg"),
  "img/kd-192.png", "img/kd-512.png",
].map(path => new URL(path, self.registration.scope).href);

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files.map(url => new Request(url, { cache: "reload" })))));
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  const shell = url.origin + url.pathname;
  if (event.request.mode === "navigate" && (shell === self.registration.scope || shell === files[0])) {
    event.respondWith((async () => {
      const cached = async () => (await caches.open(cacheName)).match(files[0]);
      try {
        const response = await fetch(event.request);
        if (response.status >= 500) return (await cached()) || response;
        return response;
      } catch {
        return (await cached()) || Response.error();
      }
    })());
  } else if (files.includes(url.href)) {
    event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(url.href)) || fetch(event.request)));
  }
});
