"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState, useSyncExternalStore, useTransition } from "react";

import { useOnlineStatus } from "@/lib/useOnlineStatus";

const neverChanges = () => () => {};

// public/sw.js adds this tag when it answers with a saved copy, holding the time
// of that copy. Read once: it describes the HTML this document was loaded from.
const savedCopy =
  typeof document === "undefined"
    ? null
    : (document.querySelector<HTMLMetaElement>('meta[name="cardio-saved-copy"]')
        ?.content ?? null);

// Longer than the worker needs on a weak signal, in case it was stopped.
const RELOAD_TIMEOUT_MS = 90_000;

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
  const router = useRouter();
  const pathname = usePathname();
  const online = useOnlineStatus();
  const [loading, setLoading] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);
  const busy = loading || refreshing;

  async function reload() {
    setLoading(true);
    setFailed(false);
    // Not a plain page reload: that would drop quantities and notes that aren't
    // saved yet. So does a refresh that fails, so first make sure it can work.
    const ok = await downloadLatest(pathname);
    setLoading(false);
    if (ok) startTransition(() => router.refresh());
    else setFailed(true);
  }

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

/** Asks the worker to download the page. Resolves to whether it is up to date. */
function downloadLatest(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const worker = navigator.serviceWorker?.controller;
    if (!worker) return resolve(true); // nothing in the way of a normal refresh
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (e) => resolve(e.data === true);
    setTimeout(resolve, RELOAD_TIMEOUT_MS, false);
    worker.postMessage({ type: "reload", path }, [port2]);
  });
}
