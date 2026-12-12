/*
 * ReadHead portal service worker (F-L13 — F04-C1 offline shell).
 *
 * Strategy:
 *  - SPA navigations: network-first with a cache fallback to the shell, so a
 *    full reload with the network gone still renders the app (the docs bundle
 *    travels with the build, FE-22).
 *  - Hashed build assets + static dirs (/assets, /fonts, /icons): cache-first
 *    — content is immutable per build.
 *  - Cross-origin requests (the backend API on :8000, anything else) are NEVER
 *    intercepted — session, streaming and privacy behaviour stay untouched.
 *
 * Registered by the web entry in production http(s) contexts only; dev mode
 * (vite HMR) and chrome-extension:// surfaces never install it.
 */
const CACHE = "readhead-portal-v1";
const SHELL = "/";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([SHELL]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches
            .open(CACHE)
            .then((cache) => cache.put(SHELL, copy))
            .catch(() => {});
          return response;
        })
        .catch(() =>
          caches
            .match(SHELL)
            .then((hit) => hit ?? caches.match("/index.html"))
            .then((hit) => hit ?? Response.error()),
        ),
    );
    return;
  }

  if (/^\/(assets|fonts|icons)\//.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then((response) => {
            const copy = response.clone();
            caches
              .open(CACHE)
              .then((cache) => cache.put(request, copy))
              .catch(() => {});
            return response;
          }),
      ),
    );
  }
});
