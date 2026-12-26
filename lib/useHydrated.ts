"use client";

import { useSyncExternalStore } from "react";

const neverChanges = () => () => {};

/** False on the server and while React takes over the server's HTML, true from then
 *  on. For anything only the browser knows, such as the URL of a saved copy or the
 *  user's time zone: showing it earlier would not match the HTML. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  );
}
