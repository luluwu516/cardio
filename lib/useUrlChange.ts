"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent } from "react";

/** For a page that keeps its filters in state and mirrors them to the URL: calls
 *  `follow` when the query string changes. The page's own writes end up here too, so
 *  `follow` must do nothing when the page already shows that query. Call this after
 *  the effect that writes the URL. */
export function useUrlChange(follow: (params: URLSearchParams) => void) {
  const searchParams = useSearchParams();
  // From the window, because `searchParams` is late: while the user types, it still
  // holds the text from a moment ago.
  const changed = useEffectEvent(() =>
    follow(new URLSearchParams(window.location.search)),
  );
  useEffect(() => changed(), [searchParams]);
}
