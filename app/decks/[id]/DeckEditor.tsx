"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { callAction, LostReplyError } from "@/lib/actionResult";
import {
  DECK_NOTE_MAX,
  MAY_BE_SAVED_MESSAGE,
  priceSummary,
} from "@/lib/cards/deck";
import type { Game } from "@/lib/cards/types";
import { savedCopiesChanged } from "@/lib/savedCopies";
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
import { DeckSearch, useDeckSearch } from "./DeckSearch";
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
}

interface BoardBounds {
  min: number;
  max: number;
}

const YGO_BOUNDS: { main: BoardBounds; extra: BoardBounds } = {
  main: { min: 40, max: 60 },
  extra: { min: 0, max: 15 },
};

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
  // Kept here, not in DeckSearch, because Store mode removes that, and because
  // the list of hidden edits needs to know which cards the search shows.
  // Wishlists default to searching all cards — you're looking for things you
  // *don't* own yet, so "From collection" would be the wrong starting point.
  const search = useDeckSearch(deckGame, isWishlist ? "all" : "owned");
  const [storeMode, setStoreMode] = useState(false);
  const [wlBusy, setWlBusy] = useState(false);
  const [wlMenuOpen, setWlMenuOpen] = useState(false);
  const [wlError, setWlError] = useState<string | null>(null);
  // Deck search and edits both need the network; disable them offline. Viewing
  // a cached deck stays read-only.
  const online = useOnlineStatus();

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

  // The list shows when each deck was last changed.
  const changedPages = [`/decks/${deckId}`, "/decks"];

  // Notes being typed, keyed by cardId. Kept here, not in the rows, because Store
  // mode removes the rows.
  const storedNotes = useMemo(
    () => new Map(mainCards.map((c) => [c.cardId, c.note ?? ""])),
    [mainCards],
  );
  const notes = useDrafts(
    storedNotes,
    async (cardId, note) => {
      await callAction(setWishlistNote, deckId, cardId, note);
      savedCopiesChanged(changedPages);
    },
    (cardId) =>
      `Note for ${mainCards.find((c) => c.cardId === cardId)?.name ?? "a card"}`,
  );
  // Removing a focused input doesn't fire its blur, so the browser's Back would
  // lose the note.
  const saveNotes = useRef(notes.saveAll);
  useEffect(() => {
    saveNotes.current = notes.saveAll;
  });
  useEffect(() => {
    // The only warning before the app is closed or the page is left for good.
    function onHide() {
      if (document.visibilityState !== "hidden" || !navigator.onLine) return;
      // Mark the drafts as sent right away, so a blur or unmount that follows
      // doesn't send them again.
      flushSync(() => saveNotes.current());
    }
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      saveNotes.current();
    };
  }, []);

  const missingRows = [...mainCards, ...extraCards]
    .map((c) => ({
      needed: c.inDeck - c.owned,
      estPriceUsd: c.estPriceUsd,
    }))
    .filter((r) => r.needed > 0);
  const estTotal = missingRows.reduce(
    (s, r) => s + (r.estPriceUsd ?? 0) * r.needed,
    0,
  );

  async function pushBuylist(run: () => Promise<string>) {
    if (wlBusy || !online || edits.hasEdits) return;
    setWlBusy(true);
    setWlError(null);
    setWlMenuOpen(false);
    try {
      const targetId = await run();
      savedCopiesChanged([`/decks/${targetId}`, "/decks"]);
      router.push(`/decks/${targetId}`);
    } catch (e) {
      setWlError(
        e instanceof LostReplyError ? MAY_BE_SAVED_MESSAGE : (e as Error).message,
      );
    } finally {
      setWlBusy(false);
    }
  }

  function confirm(externalId: string) {
    if (!online) return;
    edits.confirm(externalId, async (change) => {
      const outcome = await callAction(
        changeDeckCardQuantity,
        deckId,
        deckGame,
        externalId,
        change,
      );
      savedCopiesChanged(changedPages);
      return outcome;
    });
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
    ...search.hits.map((hit) => hit.external_id),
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
                  <p
                    role="alert"
                    className="text-xs text-red-600 dark:text-red-400"
                  >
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
              {/* The whole list is to buy, so every card counts. */}
              {mainCards.length > 0 ? ` · ${priceSummary(mainCards)}` : ""}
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
                  disabled={edits.hasEdits || !online}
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
          {wlError ? (
            <p
              role="alert"
              className="mt-2 text-xs text-red-600 dark:text-red-400"
            >
              {wlError}
            </p>
          ) : null}
        </div>
      ) : null}

      <DeckSearch
        search={search}
        deckGame={deckGame}
        isWishlist={isWishlist}
        edits={edits}
        onConfirm={confirm}
        online={online}
      />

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
  const kind = isWishlist ? "wishlist" : "deck";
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
                        aria-label={`Remove one from ${kind}`}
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
                        aria-label={`Add one to ${kind}`}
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
                  <p
                    role="alert"
                    className="text-xs text-red-600 dark:text-red-400"
                  >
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
