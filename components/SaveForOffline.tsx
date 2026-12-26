"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

import { backOnline, pageVisited } from "@/lib/savedCopies";

// Asks public/sw.js to save the page on the screen if it has no copy yet. The
// worker can't always tell by itself: the first visit loads before the worker
// controls the page, and an action that redirects brings the next page along in
// its own reply. Never resolves in dev (no worker there).
export function SaveForOffline() {
  const pathname = usePathname();

  useEffect(() => pageVisited(pathname), [pathname]);

  // Copies that couldn't be updated get another try.
  useEffect(() => {
    window.addEventListener("online", backOnline);
    return () => window.removeEventListener("online", backOnline);
  }, []);

  return null;
}
