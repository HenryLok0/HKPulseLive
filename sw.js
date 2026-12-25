/* HK Pulse Live service worker (PWA offline + repeat-visit speed).
 *
 * Cache strategy, by request kind:
 *  - Navigations / index.html : network-first, falling back to the
 *    cached shell offline. A new deploy is picked up immediately when
 *    online; offline reloads still open the app.
 *  - Versioned static assets (js/css/assets with ?v=...): cache-first.
 *    The ?v= query is part of the cache key and the cache name carries
 *    the release version, so a version bump can never serve stale code.
 *  - data/*.json|geojson?v=.. : cache-first (immutable per version).
 *    Unversioned data         : stale-while-revalidate. The ~27 MB boot
 *    payload serves instantly from cache on repeat visits while a
 *    background fetch refreshes the entry for next time. (Entries are
 *    keyed by full URL including ?v=, so new data versions land in the
 *    new cache and old ones are deleted on activate.)
 *  - Everything else same-origin GET: stale-while-revalidate.
 *  - Cross-origin requests (live weather/transport ETA APIs, OSM tiles,
 *    Leaflet/MapLibre CDNs, fonts) and any no-store request
 *    (data/events.json, live feeds): network only, never cached, so
 *    live data can never be served stale by the worker.
 *
 * Data files are NOT precached (30 MB); they enter the cache as the app
 * fetches them during the first load, so a second visit -- including
 * offline -- has the full payload. Only the small app shell is
 * precached on install.
 *
 * Update protocol (page side, implemented in app.js):
 *  - The worker does NOT skipWaiting on its own. When a new worker is
 *    installed and waiting while an old one controls the page, app.js
 *    shows an update prompt; on accept it posts
 *    { type: "SKIP_WAITING" } to registration.waiting, then reloads
 *    once on "controllerchange".
 *  - { type: "GET_VERSION" } replies on the message port with
 *    { type: "VERSION", version } for diagnostics.
 *
 * Bump VERSION together with every ?v= in index.html/js (see README).
 */

const VERSION = "20261226v";
const CACHE = `HKPULSE-v${VERSION}`;
const DATA_CACHE = "HKPULSE-data-v1"; // data survives code version bumps: revisit instant

const SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  `./css/app.css?v=${VERSION}`,
  `./js/app.js?v=${VERSION}`,
  `./js/data.js?v=${VERSION}`,
  `./js/engine.js?v=${VERSION}`,
  `./js/render.js?v=${VERSION}`,
  `./js/apis.js?v=${VERSION}`,
  `./js/land.js?v=${VERSION}`,
  `./js/roads.js?v=${VERSION}`,
  `./js/opendata.js?v=${VERSION}`,
  `./js/details.js?v=${VERSION}`,
  `./js/household.js?v=${VERSION}`,
  `./js/perf.js?v=${VERSION}`,
  `./js/reliability.js?v=${VERSION}`,
  `./js/app9.js?v=${VERSION}`,
  `./js/features.js?v=${VERSION}`,
  `./js/plus.js?v=${VERSION}`,
  `./js/liveplus.js?v=${VERSION}`,
  "./assets/icon.svg",
  "./assets/apple-touch-icon.png",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/icon-maskable-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Add individually: one missing optional asset (e.g. an icon in a
    // partial deploy) must not fail the whole install.
    await Promise.allSettled(SHELL.map((url) => cache.add(url)));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name !== CACHE && name !== DATA_CACHE)
      .map((name) => caches.delete(name)));
    if (self.registration.navigationPreload) {
      try { await self.registration.navigationPreload.enable(); } catch { /* optional */ }
    }
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  const type = event.data?.type;
  if (type === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (type === "GET_VERSION") {
    event.ports?.[0]?.postMessage({ type: "VERSION", version: VERSION });
  }
});

async function cacheFirst(request, cacheName = CACHE, ignoreSearch = false) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request, { ignoreSearch });
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

async function staleWhileRevalidate(request, event) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  const network = fetch(request)
    .then((res) => {
      if (res.ok) cache.put(request, res.clone());
      return res;
    })
    .catch(() => null);
  if (hit) {
    // Keep the worker alive until the refresh lands, but answer now.
    event.waitUntil(network);
    return hit;
  }
  const res = await network;
  if (res) return res;
  throw new Error(`offline and not cached: ${request.url}`);
}

async function networkFirstNavigation(request, event) {
  const cache = await caches.open(CACHE);
  try {
    const preload = event.preloadResponse ? await event.preloadResponse : null;
    const res = preload || await fetch(request);
    if (res.ok) {
      // Keep both keys fresh so "/" and "/index.html" work offline.
      cache.put("./index.html", res.clone());
      cache.put("./", res.clone());
    }
    return res;
  } catch {
    const hit = await cache.match(request, { ignoreSearch: true })
      || await cache.match("./index.html")
      || await cache.match("./");
    if (hit) return hit;
    return new Response(
      "<!DOCTYPE html><html lang=\"zh-HK\"><meta charset=\"utf-8\">"
      + "<title>HK Pulse Live</title><body style=\"font-family:sans-serif;"
      + "background:#070b14;color:#e8eef8;padding:24px\">"
      + "<h1>HK Pulse Live</h1><p>而家離線，第一次載入需要網絡。"
      + "請連接網絡後重新載入。</p></body></html>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // Live APIs / tiles / CDNs: network only, never cached.
  if (url.origin !== self.location.origin) return;
  // Explicit no-store (live feeds, events.json): never intercept.
  if (request.cache === "no-store" || request.cache === "no-cache") return;
  if (url.pathname.endsWith("/data/events.json")) return;

  if (request.mode === "navigate"
    || url.pathname === "/" || url.pathname.endsWith("/index.html")) {
    event.respondWith(networkFirstNavigation(request, event));
    return;
  }
  if (url.pathname.includes("/data/")) {
    // Versioned data (?v=...) is immutable for that version: serve
    // cache-first instead of revalidating ~27MB in the background on
    // every visit. Unversioned data stays stale-while-revalidate.
    event.respondWith(url.searchParams.has("v")
      ? cacheFirst(request, DATA_CACHE, true)
      : staleWhileRevalidate(request, event));
    return;
  }
  if (url.searchParams.has("v")) {
    event.respondWith(cacheFirst(request));
    return;
  }
  event.respondWith(staleWhileRevalidate(request, event));
});
