"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { defineAction, fail, type ActionResult } from "@/lib/actionResult";
import {
  buildBackup,
  hasCardData,
  readDeckRow,
  type BackupDeck,
  type BackupDeckCard,
  type BackupOwned,
  type DeckRow,
  type ImportResult,
  type ImportRow,
} from "@/lib/backup";
import {
  pickMtgColors,
  pickSetName,
  pickYgoLevel,
  pickYgoRace,
} from "@/lib/cards/rawFields";
import type { Game } from "@/lib/cards/types";
import {
  isValidChange,
  outcomeWithoutWrite,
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

// PostgREST caps each request at 1000 rows, so read in chunks, each starting
// after the last id of the one before (same as the collection page loader). Not
// .range(): it counts rows, so deleting one meanwhile would skip another.
const FETCH_CHUNK = 1000;
const BEFORE_FIRST_ID = "00000000-0000-0000-0000-000000000000";

const CARD_COLS =
  "card:cards!inner(game, external_id, name, type, frame_type, description, image_url, mana_cost, attribute, raw)";

// Calls `page` with the last row of the page before until a page isn't full.
async function readAll<T>(
  page: (
    last: T | undefined,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<ActionResult<T[]>> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await page(rows.at(-1));
    if (error) return fail(error.message);
    const chunk = (data ?? []) as T[];
    for (const row of chunk) rows.push(row);
    if (chunk.length < FETCH_CHUNK) return { ok: true, data: rows };
  }
}

// Any failed read fails the whole backup: a file with rows missing would look
// complete.
export const exportCollectionBackup = defineAction(async (): Promise<
  ActionResult<string>
> => {
  const { supabase, user } = await requireUser();

  const owned = await readAll<BackupOwned & { id: string }>((last) =>
    supabase
      .from("user_cards")
      .select(`id, quantity, variant, created_at, ${CARD_COLS}`)
      .eq("user_id", user.id)
      .gt("id", last?.id ?? BEFORE_FIRST_ID)
      .order("id", { ascending: true })
      .limit(FETCH_CHUNK),
  );
  if (!owned.ok) return owned;

  // Before the deck cards, or a deck created in between would look empty.
  const decks = await readAll<BackupDeck>((last) =>
    supabase
      .from("decks")
      .select("id, name, game, is_wishlist")
      .eq("user_id", user.id)
      .gt("id", last?.id ?? BEFORE_FIRST_ID)
      .order("id", { ascending: true })
      .limit(FETCH_CHUNK),
  );
  if (!decks.ok) return decks;

  // deck_cards has no id, so continue after the last (deck, card, board).
  const deckCards = await readAll<
    BackupDeckCard & { deck_id: string; card_id: string }
  >((last) => {
    const query = supabase
      .from("deck_cards")
      .select(
        `deck_id, card_id, board, quantity, note, deck:decks!inner(id, name, game, is_wishlist), ${CARD_COLS}`,
      )
      .eq("deck.user_id", user.id)
      .order("deck_id", { ascending: true })
      .order("card_id", { ascending: true })
      .order("board", { ascending: true })
      .limit(FETCH_CHUNK);
    if (!last) return query;
    const { deck_id: d, card_id: c, board: b } = last;
    return query.or(
      `deck_id.gt.${d},and(deck_id.eq.${d},card_id.gt.${c}),and(deck_id.eq.${d},card_id.eq.${c},board.gt.${b})`,
    );
  });
  if (!deckCards.ok) return deckCards;

  return { ok: true, data: buildBackup(owned.data, decks.data, deckCards.data) };
});

// ─── Restore import ──────────────────────────────────────────────────────────

// The client parses the CSV and sends rows in small batches to stay under the
// server-action body limit; this action is idempotent so batches are safe.
export const importCollectionBackup = defineAction(async (
  rows: ImportRow[],
): Promise<ActionResult<ImportResult>> => {
  const { supabase, user } = await requireUser();

  // 1. Rebuild the shared `cards` cache (deduped by game+external_id) straight
  //    from the backup — no API calls. Rows without full card data can still
  //    restore a quantity, but only for a card that already exists. Includes
  //    deck rows that get skipped below: a later row can rely on their `raw`.
  const externalIds = new Set<string>();
  const cardByKey = new Map<
    string,
    {
      game: Game;
      external_id: string;
      name: string;
      type: string | null;
      frame_type: string | null;
      description: string | null;
      image_url: string | null;
      mana_cost: string | null;
      attribute: string | null;
      set_name: string | null;
      race: string | null;
      level: number | null;
      colors: string[] | null;
      raw: unknown;
    }
  >();
  for (const r of rows) {
    if ((r.game !== "YGO" && r.game !== "MTG") || !r.external_id) continue;
    externalIds.add(r.external_id);
    const key = `${r.game}:${r.external_id}`;
    if (cardByKey.has(key) || !hasCardData(r)) continue;
    const raw = r.raw;
    cardByKey.set(key, {
      game: r.game,
      external_id: r.external_id,
      name: r.name,
      type: r.type,
      frame_type: r.frame_type,
      description: r.description,
      image_url: r.image_url,
      mana_cost: r.mana_cost,
      attribute: r.attribute,
      // Derive the same columns the insert path fills (schema.sql keeps them
      // in sync via its backfill) so imported cards sort/filter correctly.
      set_name: pickSetName(r.game, raw),
      race: r.game === "YGO" ? pickYgoRace(raw) : null,
      level: r.game === "YGO" ? pickYgoLevel(raw) : null,
      colors: r.game === "MTG" ? pickMtgColors(raw) : null,
      raw,
    });
  }

  const idByKey = new Map<string, string>();
  if (cardByKey.size > 0) {
    // Insert only the cards that don't exist yet — `ignoreDuplicates` means an
    // existing (shared) card is never overwritten with the client's payload, so
    // one user's import can't poison another user's view of a card. Missing
    // cards are still filled in from the backup, preserving the zero-API
    // restore. Nothing in the app refreshes a card once it is cached.
    const { error: upsertError } = await supabase
      .from("cards")
      .upsert([...cardByKey.values()], {
        onConflict: "game,external_id",
        ignoreDuplicates: true,
      });
    if (upsertError) return fail(upsertError.message);
  }

  if (externalIds.size > 0) {
    // Resolve ids for every card in the batch — both freshly inserted and
    // pre-existing (ignoreDuplicates doesn't return the skipped rows). Keyed by
    // game:external_id from the returned rows, so overlapping ids across games
    // stay disambiguated.
    const { data, error } = await supabase
      .from("cards")
      .select("id, game, external_id")
      .in("external_id", [...externalIds]);
    if (error) return fail(error.message);
    for (const c of (data ?? []) as Array<{
      id: string;
      game: string;
      external_id: string;
    }>) {
      idByKey.set(`${c.game}:${c.external_id}`, c.id);
    }
  }

  // 2. Restore ownership. Dedupe by (card_id, variant) so a single upsert batch
  //    never touches the same conflict target twice (Postgres rejects that),
  //    keeping the last occurrence.
  let noCardData = 0;
  let invalid = 0;
  const ucByKey = new Map<
    string,
    {
      user_id: string;
      card_id: string;
      variant: string;
      quantity: number;
      created_at?: string;
    }
  >();
  for (const r of rows) {
    if (r.deck) continue;
    const qty = Math.floor(Number(r.quantity));
    if (
      (r.game !== "YGO" && r.game !== "MTG") ||
      !r.external_id ||
      !r.variant ||
      !Number.isFinite(qty) ||
      qty <= 0
    ) {
      invalid += 1;
      continue;
    }
    const cardId = idByKey.get(`${r.game}:${r.external_id}`);
    if (!cardId) {
      noCardData += 1;
      continue;
    }
    ucByKey.set(`${cardId}:${r.variant}`, {
      user_id: user.id,
      card_id: cardId,
      variant: r.variant,
      quantity: qty,
      ...(r.created_at ? { created_at: r.created_at } : {}),
    });
  }

  if (ucByKey.size > 0) {
    const { error } = await supabase
      .from("user_cards")
      .upsert([...ucByKey.values()], {
        onConflict: "user_id,card_id,variant",
        // A row without created_at gets today's date. By default it would be
        // sent as null, which the database refuses, failing the whole batch.
        defaultToNull: false,
      });
    if (error) return fail(error.message);
  }

  // 3. Restore decks and wishlists.
  const decks = await restoreDecks(supabase, user.id, rows, idByKey);
  if (!decks.ok) return decks;

  return {
    ok: true,
    data: {
      ...decks.data,
      cards: new Set([...ucByKey.values()].map((u) => u.card_id)).size,
      entries: ucByKey.size,
      noCardData: noCardData + decks.data.noCardData,
      invalid,
    },
  };
});

// Creates the decks that are missing and sets the cards in the file to its
// quantities and notes. Decks that exist keep their name, and cards that aren't
// in the file stay.
async function restoreDecks(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  userId: string,
  rows: ImportRow[],
  idByKey: Map<string, string>,
): Promise<
  ActionResult<
    Pick<
      ImportResult,
      | "deckIds"
      | "deckCards"
      | "noCardData"
      | "invalidDeckRows"
      | "foreignDeckRows"
    >
  >
> {
  let noCardData = 0;
  let invalidDeckRows = 0;
  let foreignDeckRows = 0;

  const deckRows: DeckRow[] = [];
  const deckById = new Map<string, BackupDeck>();
  for (const r of rows) {
    if (!r.deck) continue;
    const row = readDeckRow(r);
    if (!row) {
      invalidDeckRows += 1;
      continue;
    }
    deckRows.push(row);
    if (!deckById.has(row.deck.id)) deckById.set(row.deck.id, row.deck);
  }

  const gameByDeck = new Map<string, string>();
  if (deckById.size > 0) {
    const { error: upsertError } = await supabase
      .from("decks")
      .upsert(
        [...deckById.values()].map((d) => ({ ...d, user_id: userId })),
        { onConflict: "id", ignoreDuplicates: true },
      );
    if (upsertError) return fail(upsertError.message);

    // An id another user has was ignored above too, and RLS hides that deck
    // here. Its rows must not be sent: RLS would refuse the whole batch.
    const { data, error } = await supabase
      .from("decks")
      .select("id, game")
      .eq("user_id", userId)
      .in("id", [...deckById.keys()]);
    if (error) return fail(error.message);
    for (const d of data) gameByDeck.set(d.id, d.game);
  }

  // Deduped by primary key, keeping the last, for the same reason as above.
  const cardByKey = new Map<string, Record<string, unknown>>();
  for (const { deck, card } of deckRows) {
    const game = gameByDeck.get(deck.id);
    if (!game) {
      foreignDeckRows += 1;
      continue;
    }
    if (game !== deck.game) {
      invalidDeckRows += 1;
      continue;
    }
    if (!card) continue;
    const cardId = idByKey.get(card.key);
    if (!cardId) {
      noCardData += 1;
      continue;
    }
    const { board, quantity, note } = card;
    cardByKey.set(`${deck.id}:${cardId}:${board}`, {
      deck_id: deck.id,
      card_id: cardId,
      board,
      quantity,
      note,
    });
  }
  if (cardByKey.size > 0) {
    const { error } = await supabase
      .from("deck_cards")
      .upsert([...cardByKey.values()], { onConflict: "deck_id,card_id,board" });
    if (error) return fail(error.message);
  }

  return {
    ok: true,
    data: {
      deckIds: [...gameByDeck.keys()],
      deckCards: cardByKey.size,
      noCardData,
      invalidDeckRows,
      foreignDeckRows,
    },
  };
}

/** Sets the quantity of one owned row, if it is still what the user saw. */
export const changeQuantity = defineAction(async (
  id: string,
  change: QuantityChange,
): Promise<ActionResult<QuantityOutcome>> => {
  if (!id || !isValidChange(change)) return fail("Invalid quantity.");
  const { expected, target } = change;

  const { supabase, user } = await requireUser();

  // Comparing and writing in one query leaves no gap for another device.
  const table = supabase.from("user_cards");
  const { data: written, error } = await (
    target === 0 ? table.delete() : table.update({ quantity: target })
  )
    .eq("id", id)
    .eq("user_id", user.id)
    .eq("quantity", expected)
    .select("id");
  if (error) return fail(error.message);

  let outcome: QuantityOutcome = { saved: true, quantity: target };
  if (written.length === 0) {
    const { data: row, error: readError } = await supabase
      .from("user_cards")
      .select("quantity")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (readError) return fail(readError.message);
    outcome = outcomeWithoutWrite(target, row?.quantity);
  }

  // Also after a conflict, so the page shows the latest quantity.
  revalidatePath("/collection");
  revalidatePath("/cards", "layout");
  return { ok: true, data: outcome };
});
