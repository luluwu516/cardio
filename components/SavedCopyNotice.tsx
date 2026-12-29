"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { compareSavedCopy } from "@/lib/savedCopies";
import { useHydrated } from "@/lib/useHydrated";
import { useOnlineStatus } from "@/lib/useOnlineStatus";
import { useReloadPage } from "@/lib/useReloadPage";

// public/sw.js adds this tag when it answers with a saved copy, holding the time
// of that copy and a hash of the rest (none if an older worker did it). Read once:
// it describes the HTML this document was loaded from.
const tag =
  typeof document === "undefined"
    ? null
    : document.querySelector<HTMLMetaElement>('meta[name="cardio-saved-copy"]');
const savedCopy = tag?.content ?? null;
const savedVersion = tag?.dataset.version;

/**
 * Says that the page on the screen is a saved copy, and from when. Every page
 * with the user's data renders this with the time it was made on the server.
 *
 * The page is a saved copy only if that is the time in the worker's tag. So the
 * notice goes away as soon as newer content arrives, whether by a link, a save or
 * a refresh, and comes back if Back shows the saved content again. The phone's
 * clock is never compared with the server's.
 *
 * It also goes away when the worker has downloaded the page again and nothing
 * changed. The page itself is never refreshed for that.
 */
export function SavedCopyNotice({ renderedAt }: { renderedAt: number }) {
  const isSaved = useHydrated() && savedCopy === String(renderedAt);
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
  const newer = useNewerCopy();

  if (newer === "same") return null;
  return (
    <div className="mb-4 flex items-center justify-between gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
      <p>
        Saved copy from{" "}
        {new Date(renderedAt).toLocaleString(undefined, {
          dateStyle: "medium",
          timeStyle: "short",
        })}
        {failed
          ? ". Couldn't reach cardIO, so this is still the saved copy."
          : newer === "changed"
            ? ". A newer version is available."
            : ""}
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

// When to try the download again after the signal may be back. Phones can say
// "online" before requests work, so not at once, and a second time if the first
// failed. Then not until the next time: the user can still press Reload.
const RETRY_DELAYS_MS = [1000, 5000];

// How the newest stored copy compares with the one on the screen, or null as long as
// that isn't known. Asked again whenever the notice comes back and never remembered:
// the user may have saved a change on another page since.
function useNewerCopy() {
  const path = usePathname();
  const [newer, setNewer] = useState<"same" | "changed" | null>(null);

  useEffect(() => {
    let lastAsked = 0;
    let isKnown = false;
    let timer: number | undefined;
    async function ask(retry = false) {
      if (!savedCopy || !savedVersion) return;
      const asked = ++lastAsked;
      const answer = await compareSavedCopy(path, savedCopy, savedVersion, retry);
      if (asked !== lastAsked) return;
      isKnown = answer !== null;
      setNewer(answer);
    }
    function retryAfter([delay, ...later]: number[]) {
      window.clearTimeout(timer);
      if (delay === undefined) return;
      const own = window.setTimeout(async () => {
        if (isKnown || !navigator.onLine) return;
        await ask(true);
        if (!isKnown && timer === own) retryAfter(later);
      }, delay);
      timer = own;
    }
    const onOnline = () => retryAfter(RETRY_DELAYS_MS);
    // A phone can miss "online" while the app is in the background, and stops
    // downloads there.
    const onVisible = () => {
      if (document.visibilityState === "visible") retryAfter(RETRY_DELAYS_MS);
    };
    // Back can bring the whole document back as the user left it, state included.
    function onPageShow(e: PageTransitionEvent) {
      if (!e.persisted) return;
      isKnown = false;
      setNewer(null);
      void ask();
    }
    void ask();
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      lastAsked = -1;
      window.clearTimeout(timer);
      timer = undefined;
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [path]);

  return newer;
}
