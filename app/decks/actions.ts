"use server";

import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { defineAction, fail, type ActionResult } from "@/lib/actionResult";
import { fetchCardRow } from "@/lib/cards/upsert";
import {
  boardForCard,
  computeMissingCards,
  MAY_BE_SAVED_MESSAGE,
} from "@/lib/cards/deck";
import type { Game } from "@/lib/cards/types";
import {
  isValidChange,
  outcomeWithoutWrite,
  planWrite,
  UNIQUE_VIOLATION,
  type QuantityChange,
  type QuantityOutcome,
} from "@/lib/quantity";

async function requireUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return { supabase, user };
}

function parseGame(raw: FormDataEntryValue | null): Game | null {
  return raw === "YGO" || raw === "MTG" ? raw : null;
}

// Server-side caps so a crafted request can't bypass the client maxLength and
// store unbounded text (the inputs are RLS-scoped to the user, so this is
// robustness, not a cross-user risk).
const NAME_MAX = 80;
const NOTE_MAX = 120;

// Bump a deck's updated_at so the Decks list "Updated …" and its ordering
// reflect card/note edits, not just renames. deck_cards changes don't touch
// the decks row on their own, so the updated_at trigger never fires for them.
async function touchDeck(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  deckId: string,
) {
  await supabase
    .from("decks")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", deckId);
}

export async function createDeck(formData: FormData) {
  const name = String(formData.get("name") ?? "")
    .trim()
    .slice(0, NAME_MAX);
  const game = parseGame(formData.get("game"));
  if (!name || !game) return;
  const isWishlist = formData.get("type") === "wishlist";

  const { supabase, user } = await requireUser();

  const { data, error } = await supabase
    .from("decks")
    .insert({ user_id: user.id, name, game, is_wishlist: isWishlist })
    .select("id")
    .single();
  // Fail back to /decks with an inline message rather than throwing into the
  // full-page error boundary — a form submit shouldn't nuke the page.
  if (error || !data) {
    redirect(
      `/decks?error=${encodeURIComponent(error?.message ?? "Couldn't create deck")}`,
    );
  }

  revalidatePath("/decks");
  redirect(`/decks/${data.id}`);
}

export async function renameDeck(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const name = String(formData.get("name") ?? "")
    .trim()
    .slice(0, NAME_MAX);
  if (!id || !name) return;

  const { supabase, user } = await requireUser();
  const { error } = await supabase
    .from("decks")
    .update({ name })
    .eq("id", id)
    .eq("user_id", user.id);
  // Back to the deck with an inline message instead of the error boundary.
  if (error) {
    redirect(
      `/decks/${id}?error=${encodeURIComponent(error.message)}`,
      RedirectType.replace,
    );
  }

  revalidatePath("/decks");
  revalidatePath(`/decks/${id}`);
  // Drops the ?error= of an earlier failed try, or its message would stay. Only
  // then: a redirect resets the editor, losing quantities not yet confirmed.
  if (formData.has("clearError")) {
    redirect(`/decks/${id}`, RedirectType.replace);
  }
}

/**
 * Set the quantity of (game, externalId) in the given deck, if it is still what
 * the user saw. The board is decided server-side from the card type (YGO
 * extra-deck monsters route to "extra", everything else to "main"). Adding the
 * first copy caches the card master row if needed; a target of 0 deletes the
 * row.
 */
export const changeDeckCardQuantity = defineAction(async (
  deckId: string,
  game: Game,
  externalId: string,
  change: QuantityChange,
): Promise<ActionResult<QuantityOutcome>> => {
  if (!isValidChange(change)) return fail("Invalid quantity.");
  const { expected, target } = change;

  const { supabase, user } = await requireUser();

  const { data: deck, error: deckError } = await supabase
    .from("decks")
    .select("id, game, is_wishlist")
    .eq("id", deckId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (deckError) return fail(deckError.message);
  if (!deck) return fail("Deck not found");
  if (deck.game !== game) return fail("Card game does not match deck game");

  // Locate (or create) the master card row.
  const { data: existingCard, error: cardError } = await supabase
    .from("cards")
    .select("id, type")
    .eq("game", game)
    .eq("external_id", externalId)
    .maybeSingle();
  if (cardError) return fail(cardError.message);
  let cardId = existingCard?.id ?? null;
  let cardType: string | null = existingCard?.type ?? null;

  if (!cardId) {
    // No card row means no deck has it, so only a first copy may create it.
    if (planWrite(change) !== "insert") {
      return { ok: true, data: outcomeWithoutWrite(target, undefined) };
    }
    const fetched = await fetchCardRow(game, externalId);
    if (!fetched.ok) return fetched;
    const row = fetched.data;
    // Insert if missing — never update a shared card row (RLS forbids update).
    const { error } = await supabase
      .from("cards")
      .upsert(row, { onConflict: "game,external_id", ignoreDuplicates: true });
    if (error) return fail(error.message);
    // Re-select the id: ignoreDuplicates returns nothing on the race where
    // another client inserted the same new card first.
    const { data: card, error: selError } = await supabase
      .from("cards")
      .select("id")
      .eq("game", game)
      .eq("external_id", externalId)
      .single();
    if (selError) return fail(selError.message);
    cardId = card.id;
    cardType = row.type;
  }

  // If the card already lives on a board in this deck, keep that board so we
  // don't ever orphan a row in main while creating a duplicate on extra (or
  // vice versa). For new entries, decide by card type — but wishlists are a
  // flat shopping list, so everything sits on 'main'.
  const { data: existing, error: existingError } = await supabase
    .from("deck_cards")
    .select("board")
    .eq("deck_id", deckId)
    .eq("card_id", cardId)
    .maybeSingle();
  if (existingError) return fail(existingError.message);

  const board: "main" | "extra" =
    (existing?.board as "main" | "extra" | undefined) ??
    (deck.is_wishlist ? "main" : boardForCard(game, cardType));

  // Comparing and writing in one query leaves no gap for another device.
  const table = supabase.from("deck_cards");
  const plan = planWrite(change);
  const { data: written, error } =
    plan === "insert"
      ? await table
          .insert({
            deck_id: deckId,
            card_id: cardId,
            board,
            quantity: target,
          })
          .select("card_id")
      : await (plan === "delete"
          ? table.delete()
          : table.update({ quantity: target })
        )
          .eq("deck_id", deckId)
          .eq("card_id", cardId)
          .eq("board", board)
          .eq("quantity", expected)
          .select("card_id");
  if (error && error.code !== UNIQUE_VIOLATION) return fail(error.message);

  let outcome: QuantityOutcome = { saved: true, quantity: target };
  if (written?.length) {
    await touchDeck(supabase, deckId);
  } else {
    const { data: row, error: readError } = await supabase
      .from("deck_cards")
      .select("quantity")
      .eq("deck_id", deckId)
      .eq("card_id", cardId)
      .maybeSingle();
    if (readError) return fail(readError.message);
    outcome = outcomeWithoutWrite(target, row?.quantity);
  }

  // Also after a conflict, so the page shows the latest quantity.
  revalidatePath(`/decks/${deckId}`);
  return { ok: true, data: outcome };
});

// Per-item wishlist note (wanted rarity / printing). Keyed by (deck, card);
// wishlist rows are all on the 'main' board.
export const setWishlistNote = defineAction(async (
  deckId: string,
  cardId: string,
  note: string,
): Promise<ActionResult> => {
  const { supabase, user } = await requireUser();

  // Ownership check via the deck (deck_cards has no user_id of its own).
  const { data: deck, error: deckError } = await supabase
    .from("decks")
    .select("id")
    .eq("id", deckId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (deckError) return fail(deckError.message);
  if (!deck) return fail("Deck not found");

  const trimmed = note.trim().slice(0, NOTE_MAX);
  const { data: written, error } = await supabase
    .from("deck_cards")
    .update({ note: trimmed || null })
    .eq("deck_id", deckId)
    .eq("card_id", cardId)
    .select("card_id");
  if (error) return fail(error.message);
  if (written.length === 0) return fail("This card is no longer on the list.");

  await touchDeck(supabase, deckId);
  revalidatePath(`/decks/${deckId}`);
  return { ok: true, data: null };
});

// ─── Buylist → wishlist ──────────────────────────────────────────────────────

// A source deck and its still-to-buy cards: quantity in the deck beyond what the
// user owns. Recomputed server-side (never trust a client-sent list). Owned rows
// are nested in the same query, because a list of card ids makes the URL too long
// at about 400 cards; RLS leaves out other users' rows.
async function missingCardsOf(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  userId: string,
  sourceDeckId: string,
): Promise<
  ActionResult<{
    name: string;
    game: Game;
    missing: Array<{ card_id: string; needed: number }>;
  }>
> {
  const { data, error } = await supabase
    .from("decks")
    .select(
      "name, game, deck_cards(card_id, quantity, card:cards(user_cards(card_id, quantity)))",
    )
    .eq("id", sourceDeckId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return fail(error.message);
  if (!data) return fail("Deck not found");

  type Row = { card_id: string; quantity: number };
  const rows = data.deck_cards as unknown as Array<
    Row & { card: { user_cards: Row[] } }
  >;
  // A Map, so a card on two boards doesn't count its owned copies twice.
  const ownedByCard = new Map(rows.map((r) => [r.card_id, r.card.user_cards]));
  const missing = computeMissingCards(rows, [...ownedByCard.values()].flat());
  if (missing.length === 0) return fail("Nothing to buy — you own it all.");
  return { ok: true, data: { name: data.name, game: data.game, missing } };
}

// Create a fresh wishlist from a deck's missing cards and return its id so the
// caller can navigate to it (in Store mode).
export const createWishlistFromDeck = defineAction(async (
  sourceDeckId: string,
): Promise<ActionResult<string>> => {
  const { supabase, user } = await requireUser();

  const result = await missingCardsOf(supabase, user.id, sourceDeckId);
  if (!result.ok) return result;
  const src = result.data;

  const { data: wl, error: wlError } = await supabase
    .from("decks")
    .insert({
      user_id: user.id,
      name: `${src.name} — buylist`,
      game: src.game,
      is_wishlist: true,
    })
    .select("id")
    .single();
  // An error without a code didn't come from the database: the reply was lost, so
  // the write may have been saved.
  if (wlError) return fail(wlError.code ? wlError.message : MAY_BE_SAVED_MESSAGE);

  const { error: insError } = await supabase.from("deck_cards").insert(
    src.missing.map((m) => ({
      deck_id: wl.id,
      card_id: m.card_id,
      board: "main",
      quantity: m.needed,
    })),
  );
  if (insError) {
    // Don't leave an empty wishlist behind; its deck_cards cascade.
    const { error: delError } = await supabase
      .from("decks")
      .delete()
      .eq("id", wl.id)
      .eq("user_id", user.id);
    // Deleted, so nothing was saved even if only the insert's reply was lost.
    if (!delError) return fail(insError.message);
    return fail(
      insError.code
        ? `${insError.message}. An empty wishlist may be left behind.`
        : MAY_BE_SAVED_MESSAGE,
    );
  }

  revalidatePath("/decks");
  return { ok: true, data: wl.id };
});

// Merge a deck's missing cards into an existing wishlist (increment quantities).
export const addMissingToWishlist = defineAction(async (
  sourceDeckId: string,
  targetWishlistId: string,
): Promise<ActionResult<string>> => {
  const { supabase, user } = await requireUser();

  const { data: target, error: targetError } = await supabase
    .from("decks")
    .select("id, is_wishlist")
    .eq("id", targetWishlistId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (targetError) return fail(targetError.message);
  if (!target || !target.is_wishlist) return fail("Wishlist not found");

  const result = await missingCardsOf(supabase, user.id, sourceDeckId);
  if (!result.ok) return result;

  const { error } = await supabase.rpc("add_to_wishlist", {
    p_deck: targetWishlistId,
    p_cards: result.data.missing,
  });
  if (error) return fail(error.code ? error.message : MAY_BE_SAVED_MESSAGE);

  await touchDeck(supabase, targetWishlistId);
  revalidatePath(`/decks/${targetWishlistId}`);
  return { ok: true, data: targetWishlistId };
});

export async function deleteDeck(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  if (!id) return;

  const { supabase, user } = await requireUser();
  const { error } = await supabase
    .from("decks")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);
  // Back to the deck with an inline message, same as renameDeck.
  if (error) {
    redirect(`/decks/${id}?error=${encodeURIComponent(error.message)}`);
  }

  revalidatePath("/decks");
  redirect("/decks");
}
