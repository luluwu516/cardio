"use client";

import { useSyncExternalStore } from "react";

import { useOnlineStatus } from "@/lib/useOnlineStatus";
import { useReloadPage } from "@/lib/useReloadPage";

const neverChanges = () => () => {};

// public/sw.js adds this tag when it answers with a saved copy, holding the time
// of that copy. Read once: it describes the HTML this document was loaded from.
const savedCopy =
  typeof document === "undefined"
    ? null
    : (document.querySelector<HTMLMetaElement>('meta[name="cardio-saved-copy"]')
        ?.content ?? null);

/**
 * Says that the page on the screen is a saved copy, and from when. Every page
 * with the user's data renders this with the time it was made on the server.
 *
 * The page is a saved copy only if that is the time in the worker's tag. So the
 * notice goes away as soon as newer content arrives, whether by a link, a save or
 * a refresh, and comes back if Back shows the saved content again. The phone's
 * clock is never compared with the server's.
 */
export function SavedCopyNotice({ renderedAt }: { renderedAt: number }) {
  const isSaved = useSyncExternalStore(
    neverChanges,
    () => savedCopy === String(renderedAt),
    () => false,
  );
  return (
    // The worker finds the time by this attribute, so it is there even when
    // nothing is shown.
    <div data-rendered-at={renderedAt} role="status">
      {isSaved ? <Notice renderedAt={renderedAt} /> : null}
    </div>
  );
}

// Only ever rendered in the browser, which knows the user's language and time zone.
function Notice({ renderedAt }: { renderedAt: number }) {
  const online = useOnlineStatus();
  const { reload, busy, failed } = useReloadPage();

  return (
    <div className="mb-4 flex items-center justify-between gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
      <p>
        Saved copy from{" "}
        {new Date(renderedAt).toLocaleString(undefined, {
          dateStyle: "medium",
          timeStyle: "short",
        })}
        {failed ? ". Couldn't reach cardIO, so this is still the saved copy." : ""}
      </p>
      <button
        onClick={reload}
        disabled={busy || !online}
        title={online ? undefined : "Unavailable offline"}
        className="shrink-0 rounded-md border border-amber-500/40 px-3 py-1.5 font-medium hover:bg-amber-500/10 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {busy ? "Loading…" : "Reload"}
      </button>
    </div>
  );
}
