"use client";

import { useEffect } from "react";

// Asks public/sw.js to save this page's HTML if it has no copy yet. A message
// rather than the worker watching requests, because the first visit can load
// before the worker controls the page. Never resolves in dev (no worker there).
export function SaveForOffline() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.ready.then((reg) =>
      reg.active?.postMessage("save-collection"),
    );
  }, []);

  return null;
}
