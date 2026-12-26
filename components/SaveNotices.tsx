"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

import {
  keepPageWhenReplyBreaks,
  outdatedPage,
  setOutdated,
  subscribeOutdated,
} from "@/lib/pageRefresh";
import {
  forgetAllSaves,
  forgetSave,
  noUnconfirmedSaves,
  subscribe,
  unconfirmedSaves,
} from "@/lib/unconfirmedSaves";
import { useOnlineStatus } from "@/lib/useOnlineStatus";
import { useReloadPage } from "@/lib/useReloadPage";

/** What the user must know about their saves when the page itself can't tell them.
 *  In the root layout, so it stays while they move between pages. */
export function SaveNotices() {
  const path = usePathname();
  const signedOut = path.startsWith("/login");
  const saves = useSyncExternalStore(
    subscribe,
    unconfirmedSaves,
    noUnconfirmedSaves,
  );
  const outdated = useSyncExternalStore(
    subscribeOutdated,
    outdatedPage,
    () => null,
  );

  useEffect(() => {
    const original = window.fetch;
    window.fetch = keepPageWhenReplyBreaks(original, () =>
      setOutdated(window.location.pathname),
    );
    return () => {
      window.fetch = original;
    };
  }, []);

  // They name cards of the user who left.
  useEffect(() => {
    if (signedOut) forgetAllSaves();
  }, [signedOut]);

  if (signedOut || (saves.length === 0 && outdated !== path)) return null;

  return (
    <div
      role="status"
      // Right above BottomTabBar.
      className="fixed inset-x-0 bottom-[calc(2.75rem+env(safe-area-inset-bottom))] z-40 mx-auto max-h-[40vh] w-full max-w-3xl space-y-2 overflow-y-auto px-4 pb-2 text-xs"
    >
      {outdated === path ? <OutdatedNotice /> : null}
      {saves.map((save) => (
        <div
          key={save.id}
          className="flex items-start justify-between gap-3 rounded-md border border-red-500/40 bg-red-50 px-3 py-2 text-red-700 shadow-lg dark:bg-red-950 dark:text-red-300"
        >
          {save.running ? (
            <p>Saving {save.label}…</p>
          ) : (
            <>
              <p>
                <span className="font-medium">{save.label}.</span>{" "}
                {save.error ??
                  "No reply came back, so this may not be saved. Check it before you change it again."}
              </p>
              <span className="flex shrink-0 gap-3">
                <Link href={save.path} className="underline">
                  Open
                </Link>
                <button onClick={() => forgetSave(save.id)} className="underline">
                  Dismiss
                </button>
              </span>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

function OutdatedNotice() {
  const online = useOnlineStatus();
  const { reload, busy, failed } = useReloadPage();
  return (
    <div className="flex items-center justify-between gap-3 rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-amber-800 shadow-lg dark:bg-amber-950 dark:text-amber-300">
      <p>
        {failed
          ? "Still can't update this page. Please try again in a few minutes."
          : "This page couldn't be updated and may show old numbers. Everything you saved without an error is saved."}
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
