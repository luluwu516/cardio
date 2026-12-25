"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { callAction, LostReplyError } from "@/lib/actionResult";
import { DECK_NOTE_MAX, MAY_BE_SAVED_MESSAGE } from "@/lib/cards/deck";
import type { Game, SearchHit } from "@/lib/cards/types";
import { SearchInput } from "@/components/SearchInput";
import { useDrafts, type Drafts } from "@/lib/useDrafts";
import { useOnlineStatus } from "@/lib/useOnlineStatus";
import { useQuantityEdits } from "@/lib/useQuantityEdits";
import { QuantityProblems } from "@/components/QuantityProblems";
import {
  addMissingToWishlist,
  changeDeckCardQuantity,
  createWishlistFromDeck,
  setWishlistNote,
} from "../actions";
import { WishlistStoreView } from "./WishlistStoreView";

export interface DeckCardDisplay {
  cardId: string;
  externalId: string;
  game: Game;
  name: string;
  type: string | null;
  /** Set/printing the card comes from — shown in Store mode so the user can
   *  tell the clerk which set to pull. MTG: the specific printing; YGO: the
   *  card's first listed set. Null when the payload carries no set info. */
  setName: string | null;
  image_url: string | null;
  inDeck: number;
  owned: number;
  /** Optional per-item note (wanted rarity / printing), chiefly for wishlists. */
  note: string | null;
  /** Human-readable reason this row violates a deck-building rule, or null if legal. */
  violation: string | null;
  estPriceUsd: number | null;
  tcgplayerUrl: string | null;
}

interface BoardBounds {
  min: number;
  max: number;
}

const YGO_BOUNDS: { main: BoardBounds; extra: BoardBounds } = {
  main: { min: 40, max: 60 },
  extra: { min: 0, max: 15 },
};

type Mode = "owned" | "all";

interface MissingRow {
  game: Game;
  name: string;
  needed: number;
  estPriceUsd: number | null;
  tcgplayerUrl: string | null;
}

export function DeckEditor({
  deckId,
  deckGame,
  isWishlist,
  wishlists,
  mainCards,
  extraCards,
}: {
  deckId: string;
  deckGame: Game;
  isWishlist: boolean;
  wishlists: Array<{ id: string; name: string }>;
  mainCards: DeckCardDisplay[];
  extraCards: DeckCardDisplay[];
}) {
  const router = useRouter();
  // Draft (live input) vs committed (drives the fetch) — same model as the
  // /search page. Both modes wait for an explicit submit so a single Enter /
  // Search press always produces one request; nothing races as the user types.
  const [query, setQuery] = useState("");
  const [committedQuery, setCommittedQuery] = useState("");
  // Wishlists default to searching all cards — you're looking for things you
  // *don't* own yet, so "From collection" would be the wrong starting point.
  const [mode, setMode] = useState<Mode>(isWishlist ? "all" : "owned");
  const [storeMode, setStoreMode] = useState(false);
  const [wlBusy, setWlBusy] = useState(false);
  const [wlMenuOpen, setWlMenuOpen] = useState(false);
  const [results, setResults] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Deck search and edits both need the network; disable them offline. Viewing
  // a cached deck stays read-only. (Export buylist is client-side — stays on.)
  const online = useOnlineStatus();

  // Clearing the input shouldn't keep showing the prior search's results.
  // Mask the committed query whenever the live input is empty rather than
  // writing back to state from an effect (which lint flags as cascading
  // renders). Old results stay in `results` until a new fetch replaces them;
  // `display` below already hides them when isValid is false.
  const effectiveCommitted = query.length === 0 ? "" : committedQuery;
  const trimmed = effectiveCommitted.trim();
  const isValid = trimmed.length >= 2;
  const canSubmit = query.trim().length >= 2;
  const display = isValid ? results : [];

  const searchPlaceholder =
    deckGame === "YGO"
      ? "Search YGO (e.g. Blue-Eyes White Dragon)"
      : "Search MTG (e.g. Black Lotus)";

  // Lookup so a search result can show "− N +" with the live in-deck count.
  // Same map keyed by externalId works for both boards because a card never
  // straddles main and extra in the same deck (see boardForCard in actions).
  // Memoised so keystrokes in the search box don't rebuild the map.
  const inDeckByExt = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of mainCards) m.set(c.externalId, c.inDeck);
    for (const c of extraCards) m.set(c.externalId, c.inDeck);
    return m;
  }, [mainCards, extraCards]);
  // Unconfirmed changes keyed by externalId, shared between the search results
  // row and the board rows so the same card adjusted in either place
  // accumulates into one Confirm.
  const edits = useQuantityEdits(inDeckByExt);

  // Notes being typed, keyed by cardId. Kept here, not in the rows, because Store
  // mode removes the rows.
  const storedNotes = useMemo(
    () => new Map(mainCards.map((c) => [c.cardId, c.note ?? ""])),
    [mainCards],
  );
  const notes = useDrafts(storedNotes, (cardId, note) =>
    callAction(setWishlistNote, deckId, cardId, note),
  );
  // Removing a focused input doesn't fire its blur, so the browser's Back would
  // lose the note.
  const saveNotes = useRef(notes.saveAll);
  useEffect(() => {
    saveNotes.current = notes.saveAll;
  });
  useEffect(() => () => saveNotes.current(), []);

  const missingRows: MissingRow[] = [...mainCards, ...extraCards]
    .map((c) => {
      const needed = Math.max(0, c.inDeck - c.owned);
      if (needed === 0) return null;
      return {
        game: c.game,
        name: c.name,
        needed,
        estPriceUsd: c.estPriceUsd,
        tcgplayerUrl: c.tcgplayerUrl,
      };
    })
    .filter((x): x is MissingRow => !!x);
  const estTotal = missingRows.reduce(
    (s, r) => s + (r.estPriceUsd ?? 0) * r.needed,
    0,
  );
  // A wishlist is entirely a buy-list, so its summary totals every card, not
  // just the not-yet-owned portion.
  const wishlistTotal = mainCards.reduce(
    (s, c) => s + (c.estPriceUsd ?? 0) * c.inDeck,
    0,
  );

  async function pushBuylist(run: () => Promise<string>) {
    if (wlBusy || edits.hasEdits) return;
    setWlBusy(true);
    setError(null);
    setWlMenuOpen(false);
    try {
      const targetId = await run();
      router.push(`/decks/${targetId}`);
    } catch (e) {
      setError(
        e instanceof LostReplyError ? MAY_BE_SAVED_MESSAGE : (e as Error).message,
      );
    } finally {
      setWlBusy(false);
    }
  }

  useEffect(() => {
    if (!isValid) return;
    const ctrl = new AbortController();
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const url =
          mode === "owned"
            ? `/api/collection/search?game=${deckGame}&q=${encodeURIComponent(trimmed)}`
            : `/api/search/${deckGame}?q=${encodeURIComponent(trimmed)}`;
        const res = await fetch(url, { signal: ctrl.signal });
        const data = (await res.json()) as
          | { results: SearchHit[] }
          | { error: string };
        if ("error" in data) {
          setError(data.error);
          setResults([]);
        } else {
          setResults(data.results);
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") {
          setError((e as Error).message);
        }
      } finally {
        setLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [trimmed, mode, deckGame, isValid]);

  function submitSearch() {
    if (!canSubmit || !online) return;
    setCommittedQuery(query);
  }

  function handleModeChange(next: Mode) {
    if (next === mode) return;
    setMode(next);
    // Clear committed so the previous mode's results don't linger; the user
    // explicitly re-presses Search to query the new mode.
    setCommittedQuery("");
    setResults([]);
    setError(null);
  }

  function confirm(externalId: string) {
    if (!online) return;
    edits.confirm(externalId, (change) =>
      callAction(changeDeckCardQuantity, deckId, deckGame, externalId, change),
    );
  }

  // Store mode fully replaces the editor with the read-only shopping view.
  if (isWishlist && storeMode) {
    return (
      <WishlistStoreView
        deckId={deckId}
        cards={mainCards}
        onExit={() => setStoreMode(false)}
      />
    );
  }

  const shownIds = new Set([
    ...inDeckByExt.keys(),
    ...display.map((hit) => hit.external_id),
  ]);
  const hiddenEdits = edits.hiddenEdits((id) => shownIds.has(id));
  // Their errors are shown in the list of hidden edits.
  for (const { key } of hiddenEdits) shownIds.add(key);

  return (
    <>
      <QuantityProblems
        problems={edits.hiddenProblems((id) => shownIds.has(id))}
        onDismiss={edits.dismiss}
      />
      {hiddenEdits.length > 0 ? (
        <section className="mb-4 rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
          <h2 className="mb-2 text-sm font-medium">Not confirmed yet</h2>
          <ul className="space-y-2">
            {hiddenEdits.map((e) => (
              <li key={e.key}>
                <div className="flex items-center justify-between gap-3">
                  <p className="min-w-0 text-sm">
                    <span className="block truncate">{e.name}</span>
                    <span className="text-xs tabular-nums text-zinc-500">
                      {e.expected} → {e.target}
                    </span>
                  </p>
                  <div className="flex shrink-0 gap-1">
                    <button
                      onClick={() => edits.cancel(e.key)}
                      disabled={e.saving}
                      className="h-8 rounded-md border border-zinc-300 px-3 text-xs font-medium hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => confirm(e.key)}
                      disabled={e.saving || !online}
                      className="h-8 rounded-md bg-zinc-900 px-3 text-xs font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
                    >
                      {e.saving ? "Saving…" : "Confirm"}
                    </button>
                  </div>
                </div>
                {e.error ? (
                  <p className="text-xs text-red-600 dark:text-red-400">
                    {e.error}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {isWishlist ? (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="min-w-0">
            <p className="text-sm font-medium">Shopping list</p>
            <p className="text-xs text-zinc-500">
              {mainCards.length} card{mainCards.length === 1 ? "" : "s"}
              {wishlistTotal > 0 ? ` · ~$${wishlistTotal.toFixed(2)}` : ""}
            </p>
            {/* Not said in Store mode itself, which is shown to shop staff. */}
            {edits.hasEdits ? (
              <p className="text-xs text-zinc-500">
                Store mode leaves out changes you haven&apos;t confirmed.
              </p>
            ) : null}
          </div>
          <button
            onClick={() => {
              notes.saveAll();
              setStoreMode(true);
            }}
            disabled={mainCards.length === 0}
            className="shrink-0 rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
          >
            Store mode →
          </button>
        </div>
      ) : missingRows.length > 0 ? (
        <div className="mb-4 rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">Missing from collection</p>
              <p className="text-xs text-zinc-500">
                {missingRows.length} card{missingRows.length === 1 ? "" : "s"}
                {estTotal > 0 ? ` · ~$${estTotal.toFixed(2)} TCGPlayer` : ""}
              </p>
              {edits.hasEdits ? (
                <p className="text-xs text-zinc-500">
                  Confirm or undo your quantity changes to add these to a
                  wishlist.
                </p>
              ) : null}
            </div>
            <div className="relative shrink-0">
              <button
                onClick={() => setWlMenuOpen((v) => !v)}
                disabled={wlBusy || !online || edits.hasEdits}
                title={online ? undefined : "Unavailable offline"}
                className="rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
              >
                {wlBusy ? "Working…" : "Add to wishlist ▾"}
              </button>
              {wlMenuOpen ? (
                <fieldset
                  disabled={edits.hasEdits}
                  className="absolute right-0 z-20 mt-1 w-56 min-w-0 overflow-hidden rounded-md border border-zinc-200 bg-white text-sm shadow-lg disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900"
                >
                  <button
                    onClick={() =>
                      pushBuylist(() =>
                        callAction(createWishlistFromDeck, deckId),
                      )
                    }
                    className="block w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    + New wishlist
                  </button>
                  {wishlists.length > 0 ? (
                    <>
                      <div className="border-t border-zinc-200 px-3 py-1 text-xs text-zinc-500 dark:border-zinc-700">
                        Add to existing
                      </div>
                      {wishlists.map((w) => (
                        <button
                          key={w.id}
                          onClick={() =>
                            pushBuylist(() =>
                              callAction(addMissingToWishlist, deckId, w.id),
                            )
                          }
                          className="block w-full truncate px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                          {w.name}
                        </button>
                      ))}
                    </>
                  ) : null}
                </fieldset>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <section className="mb-5">
        <div className="mb-2 flex items-stretch gap-2">
          <SearchInput
            value={query}
            onChange={setQuery}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitSearch();
            }}
            placeholder={searchPlaceholder}
            className="flex-1"
          />
          <button
            type="button"
            onClick={submitSearch}
            disabled={!canSubmit || !online}
            title={online ? undefined : "Search is unavailable offline"}
            className="shrink-0 rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
          >
            Search
          </button>
        </div>

        {!online ? (
          <p className="mb-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            Offline — deck search and editing are disabled.
          </p>
        ) : null}
        <div className="mb-2 inline-flex rounded-md border border-zinc-300 p-0.5 dark:border-zinc-700">
          {(["owned", "all"] as Mode[]).map((m) => (
            <button
              key={m}
              onClick={() => handleModeChange(m)}
              className={
                "rounded px-3 py-1 text-xs font-medium transition-colors " +
                (mode === m
                  ? "bg-zinc-900 text-white dark:bg-white dark:text-black"
                  : "text-zinc-700 dark:text-zinc-300")
              }
            >
              {m === "owned" ? "From collection" : "All cards"}
            </button>
          ))}
        </div>

        {error ? (
          <p className="mb-2 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        ) : null}

        {loading ? (
          <p className="text-sm text-zinc-500">Searching…</p>
        ) : isValid && display.length === 0 ? (
          mode === "owned" ? (
            <p className="text-sm text-zinc-500">
              No matches in your collection.{" "}
              <button
                onClick={() => setMode("all")}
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
          {display.map((hit) => {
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
                            · in deck {displayQty}
                          </span>
                        ) : null}
                      </p>
                    </Link>
                    <div className="flex shrink-0 items-center gap-1 self-end sm:self-auto">
                      <button
                        onClick={() => edits.adjust(key, hit.name, -1)}
                        disabled={isCommitting || displayQty === 0 || !online}
                        aria-label="Remove one from deck"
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
                        aria-label="Add to deck"
                        className="h-8 w-8 rounded-md border border-zinc-300 text-sm hover:bg-zinc-100 disabled:opacity-60 dark:border-zinc-700 dark:hover:bg-zinc-800"
                      >
                        +
                      </button>
                      <button
                        onClick={() => confirm(key)}
                        disabled={!dirty || isCommitting || !online}
                        className="ml-1 h-8 rounded-md bg-zinc-900 px-3 text-xs font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
                      >
                        {isCommitting ? "Saving…" : "Confirm"}
                      </button>
                    </div>
                  </div>
                </div>
                {saveError ? (
                  <p className="text-xs text-red-600 dark:text-red-400">
                    {saveError}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      {isWishlist ? (
        <BoardSection
          title="Cards"
          isWishlist
          cards={mainCards}
          edits={edits}
          onConfirm={confirm}
          notes={notes}
          online={online}
          bounds={null}
          emptyHint="Search above to add cards you want to buy."
        />
      ) : (
        <>
          <BoardSection
            title="Main"
            cards={mainCards}
            edits={edits}
            onConfirm={confirm}
            online={online}
            bounds={deckGame === "YGO" ? YGO_BOUNDS.main : null}
          />
          {deckGame === "YGO" ? (
            <BoardSection
              title="Extra"
              cards={extraCards}
              edits={edits}
              onConfirm={confirm}
              online={online}
              bounds={YGO_BOUNDS.extra}
              emptyHint="Fusion / Synchro / Xyz / Link monsters land here automatically."
            />
          ) : null}
        </>
      )}
    </>
  );
}

function BoardSection({
  title,
  isWishlist = false,
  cards,
  edits,
  onConfirm,
  notes,
  online,
  bounds,
  emptyHint = "No cards yet. Use the search above to add.",
}: {
  title: string;
  /** Quantities are copies still to buy, so nothing counts as missing. */
  isWishlist?: boolean;
  cards: DeckCardDisplay[];
  edits: ReturnType<typeof useQuantityEdits>;
  onConfirm: (externalId: string) => void;
  /** When set, each row shows an editable note (wanted rarity / printing). */
  notes?: Drafts;
  online: boolean;
  bounds: BoardBounds | null;
  emptyHint?: string;
}) {
  const totalCards = cards.reduce((s, c) => s + c.inDeck, 0);
  const missingOf = (c: DeckCardDisplay) =>
    isWishlist ? 0 : Math.max(0, c.inDeck - c.owned);
  const missingTotal = cards.reduce((s, c) => s + missingOf(c), 0);
  const outOfBounds =
    bounds !== null && (totalCards < bounds.min || totalCards > bounds.max);

  return (
    <section className="mb-4 rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="text-sm font-semibold">{title}</h2>
        <span className="text-xs text-zinc-500">
          <span
            className={
              outOfBounds ? "text-red-600 dark:text-red-400" : undefined
            }
          >
            {totalCards} card{totalCards === 1 ? "" : "s"}
          </span>
          {missingTotal > 0 ? (
            <>
              {" · "}
              <span className="text-red-600 dark:text-red-400">
                missing {missingTotal}
              </span>
            </>
          ) : null}
        </span>
      </div>

      {cards.length === 0 ? (
        <p className="rounded-md border border-dashed border-zinc-300 p-4 text-center text-xs text-zinc-500 dark:border-zinc-700">
          {emptyHint}
        </p>
      ) : (
        <ul className="space-y-2">
          {cards.map((dc) => {
            const missing = missingOf(dc);
            const {
              quantity: displayQty,
              dirty,
              saving: isCommitting,
              error: saveError,
            } = edits.view(dc.externalId);
            const hasViolation = !!dc.violation;
            return (
              <li
                key={dc.cardId}
                className={
                  "flex flex-col gap-1 rounded-md border p-2 " +
                  (hasViolation
                    ? "border-red-500/50 bg-red-500/5"
                    : "border-zinc-200 dark:border-zinc-800")
                }
              >
                {/* Stacked layout (matches CollectionItem): name + counts take
                    the full width on mobile; the −/+ / Confirm controls drop to
                    their own line so long card names stay readable. */}
                <div className="flex gap-3">
                  <Link
                    href={`/cards/${dc.game}/${encodeURIComponent(dc.externalId)}`}
                    aria-label={dc.name}
                    className="relative h-16 w-12 shrink-0 overflow-hidden rounded bg-zinc-100 dark:bg-zinc-800"
                  >
                    {dc.image_url ? (
                      <Image
                        src={dc.image_url}
                        alt={dc.name}
                        fill
                        sizes="48px"
                        className="object-cover"
                      />
                    ) : null}
                  </Link>
                  <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                    <Link
                      href={`/cards/${dc.game}/${encodeURIComponent(dc.externalId)}`}
                      className="block min-w-0 flex-1"
                    >
                      <p className="truncate text-sm font-medium">{dc.name}</p>
                      <p className="truncate text-xs text-zinc-500">
                        in {dc.inDeck} · owned {dc.owned}
                        {missing > 0 ? (
                          <span className="text-red-600 dark:text-red-400">
                            {" "}
                            · need {missing}
                          </span>
                        ) : null}
                      </p>
                      {dc.violation ? (
                        <p className="truncate text-xs font-medium text-red-600 dark:text-red-400">
                          {dc.violation}
                        </p>
                      ) : null}
                    </Link>
                    <div className="flex shrink-0 items-center gap-1 self-end sm:self-auto">
                      <button
                        onClick={() => edits.adjust(dc.externalId, dc.name, -1)}
                        disabled={isCommitting || displayQty === 0 || !online}
                        aria-label="Decrease"
                        className="h-8 w-8 rounded-md border border-zinc-300 text-sm hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
                      >
                        −
                      </button>
                      <span
                        className={
                          "w-6 text-center text-sm font-medium tabular-nums " +
                          (dirty ? "text-zinc-900 dark:text-zinc-100" : "")
                        }
                      >
                        {displayQty}
                      </span>
                      <button
                        onClick={() => edits.adjust(dc.externalId, dc.name, +1)}
                        disabled={isCommitting || !online}
                        aria-label="Increase"
                        className="h-8 w-8 rounded-md border border-zinc-300 text-sm hover:bg-zinc-100 disabled:opacity-60 dark:border-zinc-700 dark:hover:bg-zinc-800"
                      >
                        +
                      </button>
                      <button
                        onClick={() => onConfirm(dc.externalId)}
                        disabled={!dirty || isCommitting || !online}
                        className="ml-1 h-8 rounded-md bg-zinc-900 px-3 text-xs font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
                      >
                        {isCommitting ? "Saving…" : "Confirm"}
                      </button>
                    </div>
                  </div>
                </div>
                {saveError ? (
                  <p className="text-xs text-red-600 dark:text-red-400">
                    {saveError}
                  </p>
                ) : null}
                {notes ? (
                  <NoteField cardId={dc.cardId} notes={notes} online={online} />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// Wishlist per-item note. Saves on blur and flashes a transient "Saved ✓" so the
// silent server write has a clear confirmation — cheaper and more contextual than
// a global toast for this one field.
function NoteField({
  cardId,
  notes,
  online,
}: {
  cardId: string;
  notes: Drafts;
  online: boolean;
}) {
  const { text, saving, unsaved, error } = notes.view(cardId);
  const [focused, setFocused] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  async function save() {
    if (!online || !(await notes.save(cardId))) return;
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 1500);
  }

  const status = saving ? "Saving…" : justSaved && !unsaved ? "Saved ✓" : null;

  return (
    <div>
      <div className="relative">
        <input
          type="text"
          value={text}
          maxLength={DECK_NOTE_MAX}
          readOnly={!online}
          onChange={(e) => notes.type(cardId, e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            save();
          }}
          placeholder="Note"
          className="w-full rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 pr-14 text-xs outline-none focus:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950"
        />
        {status ? (
          <span
            className={
              "absolute right-2 top-1/2 -translate-y-1/2 text-xs " +
              (saving
                ? "text-zinc-500"
                : "text-emerald-600 dark:text-emerald-400")
            }
          >
            {status}
          </span>
        ) : null}
      </div>
      {unsaved && !saving && (!focused || !online) ? (
        <p
          role="alert"
          className="mt-1 flex items-start justify-between gap-3 text-xs text-red-600 dark:text-red-400"
        >
          <span>Note not saved yet. {error}</span>
          <button
            onClick={save}
            disabled={!online}
            className="shrink-0 underline disabled:cursor-not-allowed disabled:opacity-40"
          >
            Retry
          </button>
        </p>
      ) : null}
    </div>
  );
}
