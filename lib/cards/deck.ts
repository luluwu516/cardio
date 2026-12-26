// Pure deck-building helpers, kept out of the "use server" actions module so
// they can be unit-tested and reused without pulling in Supabase — a server-
// action file may only export async functions, so these can't live there.

import type { Game } from "./types";

// Caps on user text, applied on the server so a crafted request or an edited
// backup can't bypass the client maxLength and store unbounded text (the inputs
// are RLS-scoped to the user, so this is robustness, not a cross-user risk).
export const DECK_NAME_MAX = 80;
export const DECK_NOTE_MAX = 120;

export function limitText(text: string, max: number): string {
  // An emoji is two units long; the database refuses a half one left at the cut.
  return text.trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
}

const BUYLIST_SUFFIX = " — buylist";

/** Name of the wishlist made from a deck. Cuts the deck's name, not the suffix. */
export function buylistName(deckName: string): string {
  const max = DECK_NAME_MAX - BUYLIST_SUFFIX.length;
  return limitText(deckName, max).trimEnd() + BUYLIST_SUFFIX;
}

/** "~$12.00 · 2 cards without a price", so a partial total isn't mistaken for
 *  the whole. The dollar part is left out when no card has a price. */
export function priceSummary(
  cards: Array<{ estPriceUsd: number | null; inDeck: number }>,
  suffix = "",
): string {
  const priced = cards.filter((c) => c.estPriceUsd !== null);
  const total = priced.reduce((s, c) => s + (c.estPriceUsd ?? 0) * c.inDeck, 0);
  const unpriced = cards.length - priced.length;
  const parts: string[] = [];
  if (priced.length > 0 || unpriced === 0) {
    parts.push(`~$${total.toFixed(2)}${suffix}`);
  }
  if (unpriced > 0) {
    parts.push(`${unpriced} card${unpriced === 1 ? "" : "s"} without a price`);
  }
  return parts.join(" · ");
}

// YGO Extra Deck home: Fusion / Synchro / Xyz / Link monsters (incl. Pendulum
// and Tuner variants — substring match against the type line). Everything else,
// and every MTG card, sits on the main board.
export function boardForCard(
  game: Game,
  type: string | null,
): "main" | "extra" {
  if (game !== "YGO" || !type) return "main";
  return /fusion|synchro|xyz|link\s+monster/i.test(type) ? "extra" : "main";
}

/** Adding cards to a wishlist gave no reply, so it may have worked. Trying again
 *  would add them twice or make a second wishlist. */
export const MAY_BE_SAVED_MESSAGE =
  "The cards may already be saved. Check your wishlists before trying again.";

/** Creating a deck or wishlist gave no reply, so it may have worked. */
export const CREATE_LOST_MESSAGE =
  "It may already be created. Check your decks and wishlists before trying again.";

/** Deleting a deck or wishlist gave no reply, so it may have worked. */
export const DELETE_LOST_MESSAGE =
  "It may already be deleted. Check your decks before trying again.";

// Given a deck's card rows (possibly split across main/extra) and what the user
// owns, compute how many of each card still need buying. Collapses any board
// split to a single needed-count per card, sums owned quantities across
// variants, and drops cards already fully owned. This drives the wishlist
// buy-list, so the arithmetic is the money-adjacent bit worth pinning down.
export function computeMissingCards(
  deckCards: Array<{ card_id: string; quantity: number }>,
  owned: Array<{ card_id: string; quantity: number }>,
): Array<{ card_id: string; needed: number }> {
  const ownedByCard = new Map<string, number>();
  for (const o of owned) {
    ownedByCard.set(o.card_id, (ownedByCard.get(o.card_id) ?? 0) + o.quantity);
  }
  const neededByCard = new Map<string, number>();
  for (const r of deckCards) {
    neededByCard.set(
      r.card_id,
      (neededByCard.get(r.card_id) ?? 0) + r.quantity,
    );
  }
  const out: Array<{ card_id: string; needed: number }> = [];
  for (const [card_id, inDeck] of neededByCard) {
    const needed = inDeck - (ownedByCard.get(card_id) ?? 0);
    if (needed > 0) out.push({ card_id, needed });
  }
  return out;
}

export type DeckKind = "deck" | "wishlist";

/** The `?kind=` filter of /decks. Anything unknown means decks. */
export function parseKindParam(value: string | null): DeckKind {
  return value === "wishlist" ? "wishlist" : "deck";
}

/** /decks with its filters. The defaults (YGO decks) stay out of the URL. */
export function deckListUrl(game: Game, kind: DeckKind): string {
  const params = new URLSearchParams();
  if (game !== "YGO") params.set("game", game);
  if (kind !== "deck") params.set("kind", kind);
  const query = params.toString();
  return query ? `/decks?${query}` : "/decks";
}
