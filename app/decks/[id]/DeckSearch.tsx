"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";

import { SearchInput } from "@/components/SearchInput";
import type { Game } from "@/lib/cards/types";
import type { useQuantityEdits } from "@/lib/useQuantityEdits";
import { useSearchResults, type SearchRequest } from "@/lib/useSearchResults";

type Mode = "owned" | "all";

interface DeckSearchRequest extends SearchRequest {
  text: string;
}

/** The deck page's card search. Typing doesn't search; only a submit does. */
export function useDeckSearch(deckGame: Game, initialMode: Mode) {
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<Mode>(initialMode);
  const [request, setRequest] = useState<DeckSearchRequest | null>(null);
  const results = useSearchResults(request);

  function search(words: string, where: Mode) {
    const q = encodeURIComponent(words);
    const url =
      where === "owned"
        ? `/api/collection/search?game=${deckGame}&q=${q}`
        : `/api/search/${deckGame}?q=${q}`;
    setRequest({ url, text: words });
  }

  const text = query.trim();
  const canSubmit = text.length >= 2;

  return {
    ...results,
    query,
    mode,
    canSubmit,
    type(next: string) {
      setQuery(next);
      if (next === "") setRequest(null);
    },
    submit() {
      if (!canSubmit) return;
      // Holding Enter repeats the key; don't restart the same search each time.
      if (results.loading && request?.text === text) return;
      search(text, mode);
    },
    // The other mode waits for another press of Search.
    changeMode(next: Mode) {
      if (next === mode) return;
      setMode(next);
      setRequest(null);
    },
    /** Repeats the search that found nothing in the collection. */
    searchOutside() {
      if (!request) return;
      setMode("all");
      search(request.text, "all");
    },
  };
}

export function DeckSearch({
  search,
  deckGame,
  isWishlist,
  edits,
  onConfirm,
  online,
}: {
  search: ReturnType<typeof useDeckSearch>;
  deckGame: Game;
  isWishlist: boolean;
  /** Shared with the board rows, so both change the same edit. */
  edits: ReturnType<typeof useQuantityEdits>;
  onConfirm: (externalId: string) => void;
  online: boolean;
}) {
  const kind = isWishlist ? "wishlist" : "deck";
  const searchPlaceholder =
    deckGame === "YGO"
      ? "Search YGO (e.g. Blue-Eyes White Dragon)"
      : "Search MTG (e.g. Black Lotus)";

  function submit() {
    if (online) search.submit();
  }

  return (
    <section className="mb-5">
      <div className="mb-2 flex items-stretch gap-2">
        <SearchInput
          value={search.query}
          onChange={search.type}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
          placeholder={searchPlaceholder}
          className="flex-1"
        />
        <button
          type="button"
          onClick={submit}
          disabled={!search.canSubmit || !online}
          title={online ? undefined : "Search is unavailable offline"}
          className="shrink-0 rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
        >
          Search
        </button>
      </div>

      {!online ? (
        <p className="mb-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          Offline — {kind} search and editing are disabled.
        </p>
      ) : null}
      <div className="mb-2 inline-flex rounded-md border border-zinc-300 p-0.5 dark:border-zinc-700">
        {(["owned", "all"] as Mode[]).map((m) => (
          <button
            key={m}
            onClick={() => search.changeMode(m)}
            className={
              "rounded px-3 py-1 text-xs font-medium transition-colors " +
              (search.mode === m
                ? "bg-zinc-900 text-white dark:bg-white dark:text-black"
                : "text-zinc-700 dark:text-zinc-300")
            }
          >
            {m === "owned" ? "From collection" : "All cards"}
          </button>
        ))}
      </div>

      {search.error ? (
        <p
          role="alert"
          className="mb-2 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300"
        >
          {search.error}
        </p>
      ) : null}

      {search.loading ? (
        <p className="text-sm text-zinc-500">Searching…</p>
      ) : search.noMatches ? (
        search.mode === "owned" ? (
          <p className="text-sm text-zinc-500">
            No matches in your collection.{" "}
            <button
              onClick={search.searchOutside}
              className="underline hover:text-zinc-900 dark:hover:text-zinc-100"
            >
              Search outside collection?
            </button>
          </p>
        ) : (
          <p className="text-sm text-zinc-500">No results.</p>
        )
      ) : null}

      <ul className="space-y-2">
        {search.hits.map((hit) => {
          const key = hit.external_id;
          const {
            quantity: displayQty,
            dirty,
            saving: isCommitting,
            error: saveError,
          } = edits.view(key);
          const alreadyInDeck = displayQty > 0;
          return (
            <li
              key={`${hit.game}:${key}`}
              className={
                "flex flex-col gap-1 rounded-lg border p-2 " +
                (alreadyInDeck
                  ? "border-emerald-500/40 bg-emerald-500/5 dark:border-emerald-400/40 dark:bg-emerald-400/5"
                  : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900")
              }
            >
              {/* Stacked layout (matches CollectionItem): on mobile the name +
                  detail line take the full width and the controls drop to
                  their own line below, so long card names stay readable. */}
              <div className="flex gap-3">
                <Link
                  href={`/cards/${hit.game}/${encodeURIComponent(hit.external_id)}`}
                  aria-label={hit.name}
                  className="relative h-16 w-12 shrink-0 overflow-hidden rounded bg-zinc-100 dark:bg-zinc-800"
                >
                  {hit.image_url ? (
                    <Image
                      src={hit.image_url}
                      alt={hit.name}
                      fill
                      sizes="48px"
                      className="object-cover"
                    />
                  ) : null}
                </Link>
                <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                  <Link
                    href={`/cards/${hit.game}/${encodeURIComponent(hit.external_id)}`}
                    className="block min-w-0 flex-1"
                  >
                    <p className="truncate text-sm font-medium">{hit.name}</p>
                    <p className="truncate text-xs text-zinc-500">
                      {hit.type || "—"}
                      {hit.owned > 0 ? ` · owned ${hit.owned}` : ""}
                      {alreadyInDeck ? (
                        <span className="text-emerald-700 dark:text-emerald-300">
                          {" "}
                          · {isWishlist ? "on wishlist" : "in deck"} {displayQty}
                        </span>
                      ) : null}
                    </p>
                  </Link>
                  <div className="flex shrink-0 items-center gap-1 self-end sm:self-auto">
                    <button
                      onClick={() => edits.adjust(key, hit.name, -1)}
                      disabled={isCommitting || displayQty === 0 || !online}
                      aria-label={`Remove one from ${kind}`}
                      className="h-8 w-8 rounded-md border border-zinc-300 text-sm hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
                    >
                      −
                    </button>
                    <span
                      className={
                        "w-6 text-center text-sm font-medium tabular-nums " +
                        (displayQty > 0
                          ? "text-zinc-900 dark:text-zinc-100"
                          : "text-zinc-500")
                      }
                    >
                      {displayQty}
                    </span>
                    <button
                      onClick={() => edits.adjust(key, hit.name, +1)}
                      disabled={isCommitting || !online}
                      aria-label={`Add one to ${kind}`}
                      className="h-8 w-8 rounded-md border border-zinc-300 text-sm hover:bg-zinc-100 disabled:opacity-60 dark:border-zinc-700 dark:hover:bg-zinc-800"
                    >
                      +
                    </button>
                    <button
                      onClick={() => onConfirm(key)}
                      disabled={!dirty || isCommitting || !online}
                      className="ml-1 h-8 rounded-md bg-zinc-900 px-3 text-xs font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
                    >
                      {isCommitting ? "Saving…" : "Confirm"}
                    </button>
                  </div>
                </div>
              </div>
              {saveError ? (
                <p
                  role="alert"
                  className="text-xs text-red-600 dark:text-red-400"
                >
                  {saveError}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
