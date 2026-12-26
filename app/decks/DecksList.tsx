"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useSyncExternalStore } from "react";

import { deckListUrl, parseKindParam, type DeckKind } from "@/lib/cards/deck";
import { parseGameParam, type Game } from "@/lib/cards/types";

export interface DeckListRow {
  id: string;
  name: string;
  game: Game;
  is_wishlist: boolean;
  updated_at: string;
}

const FILTERS: Game[] = ["YGO", "MTG"];

const neverChanges = () => () => {};

/**
 * `initialGame` and `initialKind` are the filters the server rendered. The first
 * render must repeat them rather than read the URL: offline, the service worker
 * answers with a copy saved under other filters. Then the URL decides.
 */
export function DecksList({
  decks,
  initialGame,
  initialKind,
}: {
  decks: DeckListRow[];
  initialGame: Game;
  initialKind: DeckKind;
}) {
  const searchParams = useSearchParams();
  const hydrated = useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  );
  const gameFilter = hydrated
    ? parseGameParam(searchParams.get("game"))
    : initialGame;
  const kindFilter = hydrated
    ? parseKindParam(searchParams.get("kind"))
    : initialKind;

  // The History API, not the router, for the same reason as CollectionList.
  function setFilters(game: Game, kind: DeckKind) {
    window.history.replaceState(null, "", deckListUrl(game, kind));
  }

  const filtered = useMemo(
    () =>
      decks.filter(
        (d) =>
          d.game === gameFilter &&
          d.is_wishlist === (kindFilter === "wishlist"),
      ),
    [decks, gameFilter, kindFilter],
  );

  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <div className="inline-flex rounded-md border border-zinc-300 p-0.5 dark:border-zinc-700">
          {FILTERS.map((f) => (
            <button
              key={f}
              onClick={() => setFilters(f, kindFilter)}
              aria-pressed={gameFilter === f}
              className={
                "rounded px-3 py-1 text-xs font-medium transition-colors " +
                (gameFilter === f
                  ? "bg-zinc-900 text-white dark:bg-white dark:text-black"
                  : "text-zinc-700 dark:text-zinc-300")
              }
            >
              {f}
            </button>
          ))}
        </div>
        <div className="inline-flex rounded-md border border-zinc-300 p-0.5 dark:border-zinc-700">
          {(["deck", "wishlist"] as DeckKind[]).map((k) => (
            <button
              key={k}
              onClick={() => setFilters(gameFilter, k)}
              aria-pressed={kindFilter === k}
              className={
                "rounded px-3 py-1 text-xs font-medium transition-colors " +
                (kindFilter === k
                  ? "bg-zinc-900 text-white dark:bg-white dark:text-black"
                  : "text-zinc-700 dark:text-zinc-300")
              }
            >
              {k === "deck" ? "Decks" : "Wishlists"}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500 dark:border-zinc-700">
          No {gameFilter} {kindFilter === "wishlist" ? "wishlists" : "decks"} yet.
        </p>
      ) : (
        <ul className="space-y-2">
          {filtered.map((d) => (
            <li
              key={d.id}
              className="rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
            >
              <Link
                href={`/decks/${d.id}`}
                className="flex items-center justify-between gap-2 p-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{d.name}</p>
                  <p className="text-xs text-zinc-500">
                    Updated <LocalDate iso={d.updated_at} />
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {d.is_wishlist ? (
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                      Wishlist
                    </span>
                  ) : null}
                  <span className="rounded bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                    {d.game}
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// The server doesn't know the user's language or time zone, so only the browser
// writes the date. A server-made one fails hydration when the two differ.
function LocalDate({ iso }: { iso: string }) {
  return useSyncExternalStore(
    neverChanges,
    () => new Date(iso).toLocaleDateString(),
    () => "",
  );
}
