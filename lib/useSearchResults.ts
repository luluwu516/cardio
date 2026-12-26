"use client";

import { useEffect, useState } from "react";

import { UNREACHABLE_MESSAGE } from "@/lib/actionResult";
import type { SearchHit } from "@/lib/cards/types";

/** One press of Search. Make a new object each time, so that the same words
 *  search again. */
export interface SearchRequest {
  url: string;
}

/** The reply shown last. While `request` isn't the current one, the current one
 *  is still loading. */
interface Reply {
  request: SearchRequest;
  hits: SearchHit[];
  error: string | null;
}

/** Sends the request and holds its result. A newer request cancels it. Until the
 *  new reply arrives, `hits` still has the previous cards; null clears them. */
export function useSearchResults(request: SearchRequest | null) {
  const [reply, setReply] = useState<Reply | null>(null);
  if (!request && reply) setReply(null);

  useEffect(() => {
    if (!request) return;
    const ctrl = new AbortController();
    // A cancelled request must not touch what a newer one shows.
    const finish = (hits: SearchHit[], error: string | null) => {
      if (!ctrl.signal.aborted) setReply({ request, hits, error });
    };
    (async () => {
      try {
        const res = await fetch(request.url, { signal: ctrl.signal });
        const data = (await res.json()) as
          | { results: SearchHit[] }
          | { error: string };
        if ("error" in data) finish([], data.error);
        else finish(data.results, null);
      } catch {
        // No connection, or a reply that isn't ours.
        finish([], UNREACHABLE_MESSAGE);
      }
    })();
    return () => ctrl.abort();
  }, [request]);

  const loading = request !== null && reply?.request !== request;
  const hits = reply?.hits ?? [];
  const error = loading ? null : (reply?.error ?? null);
  return {
    loading,
    hits,
    error,
    noMatches: reply !== null && !loading && !error && hits.length === 0,
  };
}
