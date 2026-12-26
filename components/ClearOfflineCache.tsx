"use client";

import { useEffect } from "react";

import { deleteSavedCopies } from "@/lib/savedCopies";

// The offline shell caches authenticated HTML (the user's collection). Everyone
// who is signed out ends up on /login, so clearing the cache there guarantees a
// signed-out device can't reveal the previous session's cached pages. On a normal
// (already-signed-out) visit there's nothing to clear — a no-op.
export function ClearOfflineCache() {
  useEffect(() => {
    deleteSavedCopies().catch(() => {});
  }, []);

  return null;
}
