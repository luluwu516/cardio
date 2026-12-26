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
