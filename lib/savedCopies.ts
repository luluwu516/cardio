// Tells the service worker (public/sw.js) which saved offline copies are out of
// date. Call these only after the server has confirmed the change. They never
// throw or wait: a failed update leaves the old copy, and the change itself is
// already saved.

function send(message: object) {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const { controller, ready } = navigator.serviceWorker;
  // Straight to the controller when there is one, because the app may be closed
  // right after this. There is none on the very first visit.
  if (controller) controller.postMessage(message);
  else ready.then((reg) => reg.active?.postMessage(message));
}

export const cardPath = (game: string, externalId: string) =>
  `/cards/${game}/${encodeURIComponent(externalId)}`;

/** Every saved deck, for `cardInDecks`: any text contains the empty string. */
export const ALL_DECKS = "";

/**
 * The content of these pages changed. `cardInDecks` is the external id of a card
 * whose owned count changed: saved decks that contain it are updated too.
 */
export function savedCopiesChanged(paths: string[], cardInDecks?: string) {
  send({ type: "changed", paths, cardInDecks });
}

/** The page is gone, so its saved copy must go too. */
export function savedCopyDeleted(path: string) {
  send({ type: "deleted", path });
}

// Longer than the worker needs on a weak signal, in case it was stopped.
const RELOAD_TIMEOUT_MS = 90_000;

/** Asks the worker to download the page. Resolves to whether that worked. When it
 *  did, refresh the page: the worker then lets that request take its time. */
export function downloadLatest(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const worker = navigator.serviceWorker?.controller;
    if (!worker) return resolve(true); // nothing in the way of a normal refresh
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (e) => resolve(e.data === true);
    setTimeout(resolve, RELOAD_TIMEOUT_MS, false);
    worker.postMessage({ type: "reload", path }, [port2]);
  });
}

/** Asks the worker whether a newer copy of the page is stored, and whether it differs
 *  from the saved copy on the screen (`madeAt` and `version` in its tag). Waits for a
 *  download that is running. `retry` downloads the page once if nothing newer is
 *  stored, for when the signal may be back. Null when that can't be told. Never resolves when an
 *  older worker doesn't know the question, or when iOS stops the worker. */
export function compareSavedCopy(
  path: string,
  madeAt: string,
  version: string,
  retry: boolean,
): Promise<"same" | "changed" | null> {
  return new Promise((resolve) => {
    const worker = navigator.serviceWorker?.controller;
    if (!worker) return resolve(null);
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (e) => {
      port1.close();
      resolve(e.data);
    };
    worker.postMessage({ type: "compare", path, madeAt, version, retry }, [port2]);
  });
}

/** The page is on the screen, so it must have a saved copy. */
export function pageVisited(path: string) {
  send({ type: "visited", path });
}

export function backOnline() {
  send({ type: "online" });
}

/** Deletes every saved page. The caches also hold private pages of whoever used
 *  the device before, so call this whenever the user may have changed. */
export async function deleteSavedCopies() {
  if (!("caches" in window)) return;
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith("cardio-offline"))
      .map((name) => caches.delete(name)),
  );
}
