"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { downloadLatest } from "@/lib/savedCopies";

/** Loads the latest version of the page without losing unconfirmed changes. */
export function useReloadPage() {
  const router = useRouter();
  const pathname = usePathname();
  const [loading, setLoading] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);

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

  return { reload, busy: loading || refreshing, failed };
}
