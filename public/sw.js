const CACHE_NAME = "funaab-campus-locator-v14";
const CORE_FILES = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./images/FUNAAB%20logo.png",
  "./images/images.png",
  "./images/funaab-app-icon-192.png",
  "./images/funaab-app-icon-512.png",
  "./images/funaab-campus-roads.jpg.b64",
  "./assets/app.js",
  "./assets/index.css",
  "./data/locations.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_FILES)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request).then((response) => {
      if (response?.status === 200) {
        const copy = response.clone();
        void caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
      }
      return response;
    }).catch(async () => {
      const cached = await caches.match(event.request);
      if (cached) return cached;
      if (event.request.mode === "navigate") return (await caches.match("./index.html")) ?? Response.error();
      return Response.error();
    }),
  );
});

