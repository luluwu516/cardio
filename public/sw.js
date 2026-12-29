// cardIO offline shell.
//
// Goal: every page the user has opened can be read again with no network, or in a
// shop where the signal is too weak to load anything. The collection page ships
// every owned row and filters in the browser, so its saved copy works in full.
// Writes and live search need the network; the UI disables them offline (see
// lib/useOnlineStatus.ts), and this worker never touches their requests.
//
// Requests:
//   - /_next/static/* (immutable, hashed)  → cache-first, in STATIC
//   - page HTML                            → network, or the saved copy when offline,
//     on a 503, or when the whole page takes longer than LIMIT
//   - page data for a tapped link (RSC)    → the same, but it is never saved. When it
//     fails, Next loads the page's HTML instead, which gets the saved copy. So
//     links and direct visits always show the same one.
//   - "/"                                  → a redirect to /collection when that has a
//     saved copy, or else network. Installed apps launch at "/".
//   - the end of a Google sign-in           → network, then the saved pages are deleted
//   - /api, other /auth, non-GET, cross-origin → not handled
//   - everything else same-origin (icons)  → cache-first
//
// Each page has one saved HTML copy, without its query string. It is replaced when
// the page is opened, and when the app reports a saved change (lib/savedCopies.ts).
//
// CACHE holds private pages, so /login, signing in and signing out delete it
// (deleteSavedCopies in lib/savedCopies.ts).
// Every download opens the cache before it fetches: once /login has deleted the
// cache, that handle points at the deleted one, so a late write can't bring the
// previous user's pages back.

// Bump the suffix only when the format of the cached content changes: it deletes
// the offline collection from every device on the next activate.
const CACHE = "cardio-offline-v1";

// Scripts, styles and fonts only. Nothing private, so signing out keeps it, and a
// saved page can still run when the browser has dropped its own HTTP cache.
const STATIC = "cardio-static-v1";
const STATIC_PATH = "/_next/static/";

const HOME = "/collection";
const DECKS = "/decks";

// How long to wait for a page that has a saved copy. The user should see one within
// 5 seconds, and a phone needs part of that to show a large collection.
const LIMIT = 3500;
// After a page was too slow, use saved copies right away for this long, or until
// something loads within LIMIT again.
const SLOW_PERIOD = 15000;
// Give up on a background download after this, so it can't block the next one.
const DOWNLOAD_LIMIT = 180000;
// A download that has been silent for this long is dropped when a newer one is
// wanted. Its connection probably died while the signal was away.
const SILENT_LIMIT = 5000;

// Pages put this attribute on the message they show when a query fails. They
// still answer 200 (loading.tsx has already started the stream), so this is the
// only way to tell that a page must not replace a good saved copy.
const DO_NOT_CACHE = "data-offline-skip";
// For the same reason a missing page can answer 200. React then calls $RX with
// this. Text in the page can't look like it, because its quotes are escaped.
const NOT_FOUND = /\$RX\("[^"]*","NEXT_HTTP_ERROR_FALLBACK;404"/;

// React notes the first paint and then holds the content back for 300 ms, so that a
// streamed page doesn't flicker. A page that is already complete needs no wait.
// If React changes this text, nothing is replaced and the wait is back.
const REVEAL_DELAY = "requestAnimationFrame(function(){$RT=performance.now()});";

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
  nav{display:flex;justify-content:center;gap:.75rem;margin-top:1.5rem}
  a{padding:.75rem 1.25rem;border:1px solid #52525b;border-radius:.375rem;
    font-size:1rem;font-weight:500;color:inherit;text-decoration:none}
</style></head>
<body><div>
  <h1>You're offline</h1>
  <p>This page hasn't been saved for offline use yet.<br>
  Reconnect, or open a page you've visited before.</p>
  <nav><a href="${HOME}">Collection</a><a href="${DECKS}">Decks</a></nav>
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
        keys
          .filter((k) => k !== CACHE && k !== STATIC)
          .map((k) => caches.delete(k)),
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
  if (url.pathname === "/auth/callback" && url.searchParams.has("code")) {
    event.respondWith(signIn(req));
    return;
  }
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) {
    return; // never cache API results or the OAuth callback
  }

  if (url.pathname.startsWith(STATIC_PATH)) {
    event.respondWith(cacheFirst(req, STATIC));
    return;
  }

  if (req.headers.get("RSC") === "1" || url.searchParams.has("_rsc")) {
    const isPrefetch =
      req.headers.has("Next-Router-Prefetch") ||
      req.headers.has("Next-Router-Segment-Prefetch");
    if (isPrefetch) {
      event.respondWith(fetch(req).catch(() => oldPageData(req)));
    } else if (isAppPage(url.pathname)) {
      event.respondWith(openLink(event, url.pathname));
    }
    return;
  }

  if (req.mode === "navigate") {
    if (url.pathname === "/") event.respondWith(launch(event));
    else event.respondWith(openPage(event, url.pathname));
    return;
  }

  if (!isAppPage(url.pathname)) event.respondWith(cacheFirst(req, CACHE));
});

self.addEventListener("message", (event) => {
  const work = handleMessage(event.data, event.ports?.[0]);
  if (work) event.waitUntil(work.catch(() => {}));
});

function handleMessage(data, port) {
  switch (data?.type ?? data) {
    // The page is on the screen. Next can show one without any request this
    // worker sees: on the first visit, or after an action that redirects.
    case "visited":
      return saveIfMissing(data.path);
    // Sent by pages from before "visited" existed.
    case "save-collection":
      return saveIfMissing(HOME);
    // Something was saved on the server, so these copies are out of date.
    case "changed":
      return saveChanged(data);
    case "deleted":
      return forget(data.path);
    case "online":
      slowUntil = 0;
      return retryFailed();
    // "Load latest" on a saved copy. Answers whether the newest page is stored.
    case "reload":
      return savePath(data.path).then((ok) => {
        // The page asks for its data next. That must not time out: the user may
        // have unconfirmed changes, which a full page load would lose.
        if (ok) patient.add(data.path);
        port?.postMessage(ok);
      });
    // A saved copy is on the screen. Is a newer one stored, and does it differ?
    case "compare":
      return compare(data).then((answer) => port?.postMessage(answer));
  }
}

function isAppPage(path) {
  return /^\/(collection|search|decks|cards)(\/|$)/.test(path);
}

async function cacheFirst(req, name) {
  const cached = await caches.match(req);
  if (cached) return cached;
  const cache = await caches.open(name);
  const res = await fetch(req);
  if (res.ok) {
    if (name === STATIC) staticAdded = true;
    cache.put(req, res.clone()).catch(() => {});
  }
  return res;
}

function within(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(reject, ms, new Error("Too slow"))),
  ]);
}

// ─── Weak signal ────────────────────────────────────────────────────────────

let slowUntil = 0;
// Next opens a page in full when its data request fails, even if the user has tapped
// another link since. That includes requests WebKit cancels because another page is
// opening. The older link would win, so openPage sends it on to the newer one.
let linkCount = 0;
let linkFailedAt = 0;
// The link tapped last in each tab.
const lastTaps = new Map();
// Each page's latest data request, while it has no good answer.
const unanswered = new Map();

function newerTap(path) {
  const request = unanswered.get(path);
  if (!request || Date.now() - linkFailedAt > 1000) return null;
  const tap = lastTaps.get(request.tab);
  return tap?.count > request.count ? tap.to : null;
}

// Pages whose next data request waits as long as it takes.
const patient = new Set();

const isSlow = () => Date.now() < slowUntil;
const markSlow = () => {
  slowUntil = Date.now() + SLOW_PERIOD;
};

// ─── Requests ───────────────────────────────────────────────────────────────

// Back from Google. The saved pages can belong to someone else, because /login
// keeps them while Supabase can't tell who is signed in. Deleted after the reply:
// a download that starts before it still gets the previous user's pages.
async function signIn(req) {
  try {
    return await fetch(req);
  } finally {
    await caches.delete(CACHE);
  }
}

// The server only redirects "/" to /collection, or to /login when signed out, which
// /collection does too. So asking it first would cost a round trip for nothing.
// Without a copy, the user may be signed out, and the server's answer saves a step.
async function launch(event) {
  if (!(await savedPage(await caches.open(CACHE), HOME))) {
    try {
      const res = await fetch(event.request);
      if (res.status !== 503) return res;
    } catch {}
  }
  return Response.redirect(HOME);
}

async function openPage(event, path) {
  const req = event.request;
  const newer = newerTap(path);
  if (newer) return Response.redirect(newer);
  if (!isAppPage(path)) return fetch(req).catch(offlineResponse);

  const cache = await caches.open(CACHE);
  const copy = await savedPage(cache, path);

  // The browser's own reload button asks for a real try, even when it is slow.
  const isReload = req.cache === "reload" || req.cache === "no-cache";
  if (copy && isSlow() && !isReload) {
    event.waitUntil(jobs.get(path)?.done ?? savePath(path));
    return showCopy(copy);
  }

  const { search } = new URL(req.url);
  const load = startLoad(cache, path, () => fetch(req), search);
  if (!copy) {
    // Nothing to fall back on, so stream the page and wait as long as it takes.
    event.waitUntil(jobs.has(path) ? load.stored : startJob(path, () => load.stored));
    return load.response.catch(offlineResponse);
  }

  try {
    // Until the whole page is here, scripts included: the first bytes are only
    // the loading screen, and once they are sent there is no way back.
    const res = await within(load.ready, LIMIT);
    if (res.status !== 503) {
      event.waitUntil(load.stored.then(retryFailed));
      return res;
    }
  } catch {
    markSlow();
  }
  // Keep loading in the background, unless another download of this page is.
  event.waitUntil(jobs.get(path)?.done ?? startJob(path, () => load.stored));
  return showCopy(copy);
}

async function openLink(event, path) {
  const request = { count: ++linkCount, tab: event.clientId };
  unanswered.set(path, request);
  // A refresh of the page on the screen lacks Next-Url.
  if (event.request.headers.has("Next-Url")) {
    const to = new URL(event.request.url);
    to.searchParams.delete("_rsc");
    lastTaps.set(request.tab, { count: request.count, to: to.href });
  }
  const res = await answerLink(event, path);
  if (res.type === "error") linkFailedAt = Date.now();
  else if (unanswered.get(path) === request) unanswered.delete(path);
  return res;
}

async function answerLink(event, path) {
  const req = event.request;
  const cache = await caches.open(CACHE);
  const copy = await savedPage(cache, path);

  // Not an error when it fails: keepPage would then leave the button loading.
  if (patient.delete(path)) {
    return fetch(req).catch(() => new Response(null, { status: 503 }));
  }

  if (!copy) {
    const answer = fetch(req);
    const save = answer.then(async (res) => {
      if (!res.ok || res.redirected) return false;
      await res.clone().arrayBuffer(); // the page's own download goes first
      return download(path);
    });
    event.waitUntil(jobs.has(path) ? save : startJob(path, () => save));
    try {
      const res = await answer;
      if (res.status !== 503) return res;
    } catch {}
    return oldPageData(req);
  }

  // An error makes Next load the page's HTML, and openPage shows the saved copy.
  if (isSlow()) return Response.error();
  const abort = new AbortController();
  let failedQuery = false;
  try {
    const res = await within(
      (async () => {
        const res = await fetch(req, { signal: abort.signal });
        const text = res.ok ? await res.clone().text() : "";
        failedQuery = text.includes(DO_NOT_CACHE);
        return res;
      })(),
      LIMIT,
    );
    // Only a refresh of the page on the screen lacks Next-Url. That page keeps what it
    // shows by itself (components/PageContent.tsx).
    if (failedQuery && req.headers.has("Next-Url")) return Response.error();
    if (res.status !== 503) {
      if (res.ok && !res.redirected && !failedQuery) {
        event.waitUntil(savePath(path).then(retryFailed));
      }
      return res;
    }
  } catch {
    abort.abort();
  }
  markSlow();
  return Response.error();
}

// Older versions of this worker saved page data, and a page opened only by links may
// have nothing else until it is opened again. Next asks for the rest of what its
// prefetch returned, so the two only fit together: both must come from here.
async function oldPageData(req) {
  return (await caches.match(req, { ignoreSearch: true })) ?? Response.error();
}

// Tells the page that it is a saved copy, and which one: SavedCopyNotice compares
// `content` with the time its own content was made, and sends `data-version` back
// in "compare". Pages saved by earlier versions read `content` only.
async function showCopy(res) {
  const { html, madeAt, version } = await readCopy(res);
  const mark = madeAt
    ? `<meta name="cardio-saved-copy" content="${madeAt}" data-version="${version}">`
    : "";
  return completePage(
    html.replace("<head>", () => `<head>${mark}<script>(${keepPage})()</script>`),
  );
}

const HASH_LENGTH = 64;

// `version` is a hash of the page without the time it was made, so it is the same as
// long as nothing else changed. The query string follows it: it changes the page too,
// so copies opened with different ones can't be compared.
async function readCopy(res) {
  const html = await res.text();
  const madeAt = html.match(/data-rendered-at="(\d+)"/)?.[1];
  if (!madeAt) return { html };
  const text = new TextEncoder().encode(unordered(html).replaceAll(madeAt, ""));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", text));
  const hex = [...hash].map((b) => b.toString(16).padStart(2, "0")).join("");
  const search = encodeURIComponent(res.headers.get(SEARCH_HEADER) ?? "");
  return { html, madeAt, version: hex + search };
}

// The parts of a page in a fixed order. Next streams the page and, in scripts, the
// data it was made from. How these are cut and mixed depends on how fast the database
// answered, so the same page doesn't always have the same HTML. Nothing is left out: if
// Next changes this format, the same page can look changed, but never the other way.
function unordered(html) {
  let data = "";
  const rest = html.replace(
    /<script>self\.__next_f\.push\(\[1,"([^]*?)"\]\)<\/script>/g,
    (_, part) => {
      data += part;
      return "";
    },
  );
  const parts = rest
    .replace(/<script|<div hidden/g, "\n$&")
    .replaceAll("</script>", "</script>\n")
    .split("\n");
  return [...parts, ...data.split("\\n")].sort().join("\n");
}

async function storedCopy(path) {
  const copy = await savedPage(await caches.open(CACHE), path);
  return copy && readCopy(copy);
}

// Compares the copy on the screen with the stored one, after any download that is
// running: "same", "changed", or null when that can't be told. Worked out from the
// cache every time, because iOS stops this worker whenever it likes. `retry`: the
// signal may be back, so download the page once if nothing newer is stored.
async function compare({ path, madeAt, version, retry }) {
  const isHung =
    retry && jobs.has(path) && Date.now() - heardAt.get(path) > SILENT_LIMIT;
  if (isHung) void savePath(path); // drops it and starts again
  await jobs.get(path)?.done;
  let stored = await storedCopy(path);
  if (retry && !isHung && stored?.madeAt === madeAt) {
    await (jobs.get(path)?.done ?? savePath(path));
    stored = await storedCopy(path);
  }
  // The time is the same when the download failed: this is still the same copy.
  if (!stored?.madeAt || stored.madeAt === madeAt) return null;
  if (stored.version === version) return "same";
  const sameSearch =
    stored.version.slice(HASH_LENGTH) === version.slice(HASH_LENGTH);
  return sameSearch ? "changed" : null;
}

// Runs in the page, not here. When a page can't get its own data again, Next loads
// the whole page. One that asks as soon as it opens then loads forever: /search did
// that in earlier versions, and copies of it are still on devices. So the page is
// never told about the failure and stays as it is. A request that this worker leaves
// unanswered would not do: WebKit cancels it when the user taps a link, and Next
// takes that for a failure too, which brings the user back.
function keepPage() {
  const send = window.fetch;
  window.fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    // Next-Url is the page the user is on. Only a refresh lacks it. The address bar
    // can already show where a tapped link goes.
    const from = headers.get("Next-Url") ?? location.pathname;
    const isOwnData =
      headers.get("RSC") === "1" &&
      new URL(input, location.href).pathname === from;
    try {
      return await send(input, init);
    } catch (error) {
      if (isOwnData) return new Promise(() => {});
      throw error;
    }
  };
}

function completePage(html) {
  return new Response(html.replace(REVEAL_DELAY, ""), {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

// ─── Saved copies ───────────────────────────────────────────────────────────

// Downloads can finish out of order. Each gets a number when it starts, and
// `newest` holds the number of the last one stored (or removed) per page.
let lastLoad = 0;
const newest = new Map();

// Starts loading a page. `response` is the answer itself, `ready` the same once
// every byte and script is here, and `stored` whether the saved copy now matches
// the server.
function startLoad(cache, path, request, search = "") {
  const id = ++lastLoad;
  const startedAt = Date.now();
  const response = request();
  heardAt.set(path, startedAt);
  const page = response.then(async (res) => {
    // Cloned before the caller can use up the body.
    const html = res.ok && isHtml(res) ? readPage(path, res.clone()) : null;
    return { res, html };
  });
  const loaded = page.then(async ({ res, html }) => {
    if (!html) return { res, html: null };
    const text = await html;
    const assets = assetsOf(text);
    inUse.set(id, assets);
    const complete = await saveAssets(assets);
    if (Date.now() - startedAt < LIMIT) slowUntil = 0;
    return { res, html: complete ? text : null };
  });
  const stored = loaded
    .then(({ res, html }) => {
      if (res.status === 404 || (html && NOT_FOUND.test(html))) {
        return removeCopies(cache, path, id);
      }
      return html ? store(cache, path, id, html, search) : false;
    })
    .finally(() => inUse.delete(id));
  // Callers may ignore some of these, and a failure is not an error here.
  const ready = loaded.then(({ res, html }) => {
    if (!html) return res;
    // A query failed. The caller has a saved copy, which says more than the error.
    if (html.includes(DO_NOT_CACHE)) return new Response(null, { status: 503 });
    return completePage(html);
  });
  for (const p of [response, page, ready, stored]) p.catch(() => {});
  return { response, ready, stored };
}

// Like res.text(), but notes when the last part arrived.
async function readPage(path, res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let html = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return html + decoder.decode();
    heardAt.set(path, Date.now());
    html += decoder.decode(value, { stream: true });
  }
}

function isHtml(res) {
  return (res.headers.get("Content-Type") ?? "").startsWith("text/html");
}

// One write at a time, so checking the number and writing can't be interleaved.
let writing = Promise.resolve();
function inTurn(write) {
  const done = writing.then(write);
  writing = done.catch(() => {});
  return done;
}

// The query string a page was opened with. Copies are stored without it.
const SEARCH_HEADER = "X-Cardio-Search";

async function store(cache, path, id, html, search) {
  // The ending is missing when the server or the connection stopped halfway.
  if (html.includes(DO_NOT_CACHE) || !html.trimEnd().endsWith("</html>")) {
    return false;
  }
  const saved = await inTurn(async () => {
    if (id < (newest.get(path) ?? 0)) return true; // a newer one is stored
    await cache.put(
      pageUrl(path),
      new Response(html, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          Date: new Date().toUTCString(),
          [SEARCH_HEADER]: search,
        },
      }),
    );
    newest.set(path, id);
    // Left by older versions: one copy per query string, and page data. Only
    // deleted now that the new copy is stored.
    for (const key of await everyEntry(cache, path)) {
      if (key.url !== pageUrl(path)) await cache.delete(key);
    }
    await removeOldAssets();
    return true;
  });
  failed.delete(path);
  await saveListOf(cache, path);
  return saved;
}

function removeCopies(cache, path, id) {
  return inTurn(async () => {
    if (id < (newest.get(path) ?? 0)) return true;
    newest.set(path, id);
    failed.delete(path);
    for (const key of await everyEntry(cache, path)) await cache.delete(key);
    return true;
  });
}

// A deck that the saved list doesn't show was just created.
async function saveListOf(cache, path) {
  if (!path.startsWith(`${DECKS}/`)) return;
  const list = await savedPage(cache, DECKS);
  if (list && !(await list.text()).includes(path.slice(DECKS.length + 1))) {
    await savePath(DECKS);
  }
}

const pageUrl = (path) => self.location.origin + path;

// ignoreVary: page data saved by older versions only matches requests with the
// same router headers otherwise.
function everyEntry(cache, path) {
  return cache.keys(pageUrl(path), { ignoreSearch: true, ignoreVary: true });
}

// The most recently saved HTML of a page. Older versions of this worker saved one
// copy per full URL, so there can be several. Compares the Date header rather than
// trusting the order in which the browser lists cached entries.
async function savedPage(cache, path) {
  let latest;
  let latestAt = -1;
  for (const key of await cache.keys(pageUrl(path), { ignoreSearch: true })) {
    const res = await cache.match(key);
    const at = Date.parse(res?.headers.get("Date")) || 0;
    if (res && isHtml(res) && at >= latestAt) {
      latest = res;
      latestAt = at;
    }
  }
  return latest;
}

// ─── Downloads in the background ────────────────────────────────────────────

// The download running for each page. `again` queues exactly one more, however
// many changes arrive meanwhile: it starts after them, so it includes them all.
const jobs = new Map();
// When each page's latest load last received something.
const heardAt = new Map();
// Pages whose copy is out of date because the download failed.
const failed = new Set();

// `start` returns what startLoad calls `stored`. The signal it gets ends a download
// that isn't needed any more.
function startJob(path, start = (signal) => download(path, signal)) {
  const job = { again: false };
  job.done = (async () => {
    for (;;) {
      const stop = new AbortController();
      const stopped = new Promise((resolve) => {
        stop.signal.addEventListener("abort", () => resolve(false));
      });
      job.stop = () => stop.abort();
      const timer = setTimeout(job.stop, DOWNLOAD_LIMIT);
      const ok = await Promise.race([start(stop.signal), stopped]).catch(
        () => false,
      );
      clearTimeout(timer);
      if (!job.again) {
        jobs.delete(path);
        return ok;
      }
      job.again = false;
      start = (signal) => download(path, signal);
    }
  })();
  jobs.set(path, job);
  return job.done;
}

// Saves the page as it is now. Resolves to whether that worked.
function savePath(path) {
  if (!isAppPage(path)) return Promise.resolve(false);
  const job = jobs.get(path);
  if (!job) return startJob(path);
  job.again = true;
  if (Date.now() - heardAt.get(path) > SILENT_LIMIT) job.stop();
  return job.done;
}

async function download(path, signal) {
  // Before the first wait, or this new download looks silent since the last one.
  heardAt.set(path, Date.now());
  const cache = await caches.open(CACHE);
  // "manual" so a redirect to /login isn't followed and saved as this page.
  const { stored } = startLoad(cache, path, () =>
    fetch(path, { redirect: "manual", signal }),
  );
  const ok = await stored.catch(() => false);
  if (!ok) failed.add(path);
  return ok;
}

async function saveIfMissing(path) {
  if (!isAppPage(path)) return;
  await jobs.get(path)?.done; // the page may be saving itself right now
  if (!(await savedPage(await caches.open(CACHE), path))) await savePath(path);
}

// One page after another, so a restore with many decks doesn't flood the server.
async function saveChanged({ paths, cardInDecks }) {
  // Started together: these are what the user just changed.
  const first = paths.map(savePath);
  if (cardInDecks !== undefined) {
    const cache = await caches.open(CACHE);
    const saved = (await cache.keys()).map((key) => new URL(key.url).pathname);
    for (const path of new Set(saved)) {
      if (!path.startsWith(`${DECKS}/`) || paths.includes(path)) continue;
      const html = await (await savedPage(cache, path))?.text();
      if (html?.includes(cardInDecks)) await savePath(path);
    }
  }
  await Promise.all(first);
}

function forget(path) {
  const job = jobs.get(path);
  if (job) job.again = false;
  // Numbered like a load, so one that started earlier can't bring the page back.
  const id = ++lastLoad;
  return caches.open(CACHE).then((cache) => removeCopies(cache, path, id));
}

async function retryFailed() {
  for (const path of [...failed]) {
    // Another download may have saved it by now.
    if (failed.has(path)) await savePath(path);
  }
}

// ─── Scripts, styles and fonts ──────────────────────────────────────────────

// Files needed by pages that are being saved, per load. No saved page mentions
// them yet, so removeOldAssets has to be told.
const inUse = new Map();
// Set when a file was added, which is when an older one may no longer be needed.
let staticAdded = false;

function assetsOf(html) {
  return [
    ...new Set(html.match(/\/_next\/static\/[\w./~-]+\.(?:js|css|woff2)/g)),
  ];
}

// Returns whether all of them are stored. Looks in every cache, because older
// versions kept these files in CACHE.
async function saveAssets(paths) {
  const cache = await caches.open(STATIC);
  const results = await Promise.all(
    paths.map(async (path) => {
      if (await cache.match(path)) return true;
      const res = (await caches.match(path)) ?? (await fetch(path));
      if (!res.ok) return false;
      await cache.put(path, res);
      staticAdded = true;
      return true;
    }),
  );
  return results.every(Boolean);
}

// Deletes the files of earlier deployments that no saved page mentions. A file can
// also be named by another one (a font by its stylesheet), without its folder.
async function removeOldAssets() {
  if (!staticAdded) return;
  staticAdded = false;
  const files = [];
  const texts = [];
  // Opened again on purpose: a load that started before /login deleted the cache
  // still holds the deleted one, which doesn't list the next user's pages.
  for (const c of [await caches.open(STATIC), await caches.open(CACHE)]) {
    for (const key of await c.keys()) {
      const { pathname } = new URL(key.url);
      if (pathname.startsWith(STATIC_PATH)) files.push({ c, key, pathname });
      else {
        const res = await c.match(key);
        if (res?.headers.get("Content-Type")?.startsWith("text/")) {
          texts.push(await res.text());
        }
      }
    }
  }
  let left = files;
  let search = [...texts, ...[...inUse.values()].flat()];
  while (search.length > 0 && left.length > 0) {
    const found = left.filter(({ pathname }) => {
      const name = pathname.slice(pathname.lastIndexOf("/") + 1);
      return search.some((text) => text.includes(name));
    });
    left = left.filter((f) => !found.includes(f));
    search = await Promise.all(found.map(readText));
  }
  for (const { c, key } of left) await c.delete(key);
}

async function readText({ c, key, pathname }) {
  if (!/\.(js|css)$/.test(pathname)) return "";
  return (await (await c.match(key))?.text()) ?? "";
}
