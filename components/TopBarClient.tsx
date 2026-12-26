"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";

import { signOut } from "@/app/login/actions";
import { callAction, LostReplyError } from "@/lib/actionResult";
import { SIGN_OUT_FAILED_MESSAGE } from "@/lib/auth/outage";
import { deleteSavedCopies } from "@/lib/savedCopies";
import { useOnlineStatus } from "@/lib/useOnlineStatus";

const HIDE_ON_PREFIXES = ["/login", "/auth"];

export function TopBarClient({ name }: { name: string }) {
  const pathname = usePathname();
  const online = useOnlineStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Not a form action: when one throws, the error screen replaces the whole app,
  // and with it the user's unconfirmed changes.
  async function onSignOut() {
    setBusy(true);
    setError(null);
    try {
      await callAction(signOut);
    } catch (e) {
      setBusy(false);
      setError(
        e instanceof LostReplyError ? SIGN_OUT_FAILED_MESSAGE : (e as Error).message,
      );
      return;
    }
    await deleteSavedCopies().catch(() => {});
    // A full load, so nothing of this session stays in memory.
    window.location.replace("/login");
  }

  if (HIDE_ON_PREFIXES.some((p) => pathname.startsWith(p))) {
    return null;
  }

  return (
    <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur dark:border-zinc-800 dark:bg-black/95">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-end gap-3 px-4 py-2">
        <span className="min-w-0 truncate text-xs text-zinc-600 dark:text-zinc-400">
          Hello,{" "}
          <span className="font-medium text-zinc-900 dark:text-zinc-100">
            {name}
          </span>
        </span>
        <button
          onClick={onSignOut}
          disabled={!online || busy}
          title={online ? undefined : "Sign out is unavailable offline"}
          className="shrink-0 rounded-md border border-zinc-300 px-2 py-1 text-xs font-medium hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
          {busy ? "Signing out…" : "Sign out"}
        </button>
      </div>
      {error ? (
        <p
          role="alert"
          className="mx-auto w-full max-w-5xl px-4 pb-2 text-right text-xs text-red-600 dark:text-red-400"
        >
          {error}
        </p>
      ) : null}
    </header>
  );
}
