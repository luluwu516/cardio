// cardIO offline shell.
//
// Goal (scoped): let the user browse their already-visited pages — chiefly
// /collection — with no network. The collection page ships every owned row in
// its payload and does all filter/sort/search client-side, so once the page is
// cached the whole read-only browsing experience works offline "for free".
// Writes (quantity edits, deck edits, backup) and live search need the network;
// the UI disables those buttons when offline (see lib/useOnlineStatus.ts), and
// this worker never caches their requests.
//
// Strategy:
//   - static build assets (/_next/static/*, immutable + hashed) → cache-first
//   - page documents + RSC payloads                             → network-first,
//     falling back to the cache when offline or when the server answers 503
//     (the proxy does that while Supabase is down). Each page keeps one HTML
//     copy, whatever its query string: see savePage() and latestPage()
//   - "/" in those same cases                                   → redirect to
//     /collection, which "/" does online too. Installed apps launch at "/", and
//     a redirect is never cached.
//   - everything else same-origin                               → cache-first
//   - /api/* and /auth/* (dynamic / security-sensitive)         → passthrough
//   - non-GET (server actions, mutations) and cross-origin      → passthrough
//
// Next often shows /collection without requesting its HTML, e.g. after signing in
// with email, but launching the app offline needs that HTML. So the page sends a
// message once it has loaded, and saveCollection() downloads the HTML if missing.
//
// The cache holds authenticated HTML, so it's wiped on logout — see
// components/ClearOfflineCache.tsx, mounted on the login page.

// Bump the suffix only when the format of the cached content changes: it deletes
// the offline collection from every device on the next activate.
const CACHE = "cardio-offline-v1";

const HOME = "/collection";

// Sent by app/collection/SaveForOffline.tsx.
const SAVE_COLLECTION = "save-collection";

// Pages put this attribute on the message they show when a query fails. They
// still answer 200 (loading.tsx has already started the stream), so this is the
// only way to tell that a page must not replace a good cached copy.
const DO_NOT_CACHE = "data-offline-skip";

const OFFLINE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Offline · cardIO</title>
<style>
  html,body{height:100%;margin:0}
  body{display:flex;align-items:center;justify-content:center;
    font-family:system-ui,-apple-system,sans-serif;background:#18181b;color:#e4e4e7;
    text-align:center;padding:24px}
  h1{font-size:1.25rem;margin:0 0 .5rem}
  p{font-size:.875rem;color:#a1a1aa;margin:0}
</style></head>
<body><div>
  <h1>You're offline</h1>
  <p>This page hasn't been saved for offline use yet.<br>
  Reconnect, or open a page you've visited before.</p>
</div></body></html>`;

function offlineResponse() {
  return new Response(OFFLINE_HTML, {
    status: 503,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // card-art CDNs, etc.
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) {
    return; // never cache API results or the OAuth callback
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(req));
    return;
  }

  const isRsc =
    req.headers.get("RSC") === "1" || url.searchParams.has("_rsc");
  if (req.mode === "navigate" || isRsc) {
    event.respondWith(networkFirst(event));
    return;
  }

  event.respondWith(cacheFirst(req));
});

self.addEventListener("message", (event) => {
  if (event.data === SAVE_COLLECTION) event.waitUntil(saveCollection());
});

async function cacheFirst(req) {
  const cached = await caches.match(req);
  if (cached) return cached;
  try {
    const res = await fetch(req);
    if (res && res.ok) {
      const cache = await caches.open(CACHE);
      cache.put(req, res.clone());
    }
    return res;
  } catch {
    return cached || Response.error();
  }
}

// Reads its own copy of the response, so the page isn't held up. Returns whether
// the response was saved.
async function cachePage(cache, req, res) {
  const text = await res.clone().text();
  if (text.includes(DO_NOT_CACHE)) return false;
  await cache.put(req, res);
  return true;
}

function isHtml(res) {
  return (res.headers.get("Content-Type") ?? "").startsWith("text/html");
}

// Every saved HTML copy of the page at `url`, ignoring the query string. Older
// versions of this worker saved one copy per full URL, so there can be several.
async function savedPages(cache, url) {
  const keys = await cache.keys(url, { ignoreSearch: true });
  const pages = await Promise.all(
    keys.map(async (key) => ({ key, res: await cache.match(key) })),
  );
  return pages.filter(({ res }) => res && isHtml(res));
}

// Saves a page's HTML without its query string, so the next visit replaces this
// copy however the page was opened. Copies left by older versions are deleted,
// but only once the new one is stored.
async function savePage(cache, url, res) {
  const { origin, pathname } = new URL(url, self.location.origin);
  const pageUrl = origin + pathname;
  if (!(await cachePage(cache, pageUrl, res))) return;
  for (const { key } of await savedPages(cache, pageUrl)) {
    if (key.url !== pageUrl) await cache.delete(key);
  }
}

// The most recently saved HTML copy. Compares the server's Date header rather
// than trusting the order in which the browser lists cached entries.
async function latestPage(cache, url) {
  const savedAt = ({ res }) => Date.parse(res.headers.get("Date")) || 0;
  const pages = await savedPages(cache, url);
  if (pages.length === 0) return undefined;
  return pages.reduce((a, b) => (savedAt(b) >= savedAt(a) ? b : a)).res;
}

// The latest write of the /collection HTML. The page can send its message while
// its own HTML is still being saved, and waiting avoids a second download.
let collectionWrite = Promise.resolve();

function saveCollection() {
  collectionWrite = collectionWrite.catch(() => {}).then(async () => {
    // Open the cache before fetching. If /login deletes it meanwhile, this handle
    // still points at the deleted cache, so private data can't be written back.
    const cache = await caches.open(CACHE);
    // Next's `Vary: rsc` keeps this from matching a cached RSC payload.
    if (await cache.match(HOME, { ignoreSearch: true })) return;
    // "manual" so a redirect to /login isn't followed and saved as /collection.
    const res = await fetch(HOME, { redirect: "manual" });
    if (res.ok) await savePage(cache, HOME, res);
  });
  // Failing only means no offline copy yet; the next visit tries again.
  return collectionWrite.catch(() => {});
}

async function networkFirst(event) {
  const req = event.request;
  const { pathname } = new URL(req.url);
  const isPage = req.mode === "navigate";
  const cache = await caches.open(CACHE);
  // `ignoreSearch` so a cached page still matches when Next appends a per-build
  // `?_rsc=` hash to the client-navigation request.
  const fromCache = async () =>
    (isPage && (await latestPage(cache, req.url))) ||
    cache.match(req, { ignoreSearch: true });
  try {
    const res = await fetch(req);
    if (res.ok) {
      const write =
        isPage && isHtml(res)
          ? savePage(cache, req.url, res.clone())
          : cachePage(cache, req, res.clone());
      event.waitUntil(write);
      if (isPage && pathname === HOME) collectionWrite = write;
    }
    if (res.status === 503) {
      if (isPage && pathname === "/") return Response.redirect(HOME);
      return (await fromCache()) ?? res;
    }
    return res;
  } catch {
    if (isPage && pathname === "/") return Response.redirect(HOME);
    const cached = await fromCache();
    if (cached) return cached;
    if (isPage) return offlineResponse();
    return Response.error();
  }
}
