"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { defineAction, fail, type ActionResult } from "@/lib/actionResult";
import { loadFailed, notSaved, saveFailed } from "@/lib/dbError";
import { fetchCardRow } from "@/lib/cards/upsert";
import type { Game } from "@/lib/cards/types";
import {
  isValidChange,
  outcomeWithoutWrite,
  planWrite,
  UNIQUE_VIOLATION,
  type QuantityChange,
  type QuantityOutcome,
} from "@/lib/quantity";

/**
 * Set the user's owned quantity of a specific variant (YGO rarity / MTG finish)
 * of (game, externalId), if it is still what the user saw. Used by the
 * card-detail variant picker.
 *
 * - Adding the first copy fetches and caches the master card row if it is not
 *   yet in `cards`.
 * - A target of 0 deletes the row.
 */
export const applyDelta = defineAction(async (
  game: Game,
  externalId: string,
  variant: string,
  change: QuantityChange,
): Promise<ActionResult<QuantityOutcome>> => {
  if (!variant) return fail("variant is required");
  if (!isValidChange(change)) return fail("Invalid quantity.");
  const { expected, target } = change;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Locate (or create) the master card row.
  const { data: existingCard, error: cardError } = await supabase
    .from("cards")
    .select("id")
    .eq("game", game)
    .eq("external_id", externalId)
    .maybeSingle();
  if (cardError) return fail(notSaved(cardError));
  let cardId = existingCard?.id ?? null;

  if (!cardId) {
    // No card row means nobody owns it, so only a first copy may create it.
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
    if (error) return fail(notSaved(error));
    // Re-select the id: ignoreDuplicates returns nothing on the race where
    // another client inserted the same new card between our check and insert.
    const { data: card, error: selError } = await supabase
      .from("cards")
      .select("id")
      .eq("game", game)
      .eq("external_id", externalId)
      .single();
    if (selError) return fail(notSaved(selError));
    cardId = card.id;
  }

  // Comparing and writing in one query leaves no gap for another device.
  const table = supabase.from("user_cards");
  const plan = planWrite(change);
  const { data: written, error } =
    plan === "insert"
      ? await table
          .insert({
            user_id: user.id,
            card_id: cardId,
            variant,
            quantity: target,
          })
          .select("id")
      : await (plan === "delete"
          ? table.delete()
          : table.update({ quantity: target })
        )
          .eq("user_id", user.id)
          .eq("card_id", cardId)
          .eq("variant", variant)
          .eq("quantity", expected)
          .select("id");
  if (error && error.code !== UNIQUE_VIOLATION) return fail(saveFailed(error));

  let outcome: QuantityOutcome = { saved: true, quantity: target };
  if (!written?.length) {
    const { data: row, error: readError } = await supabase
      .from("user_cards")
      .select("quantity")
      .eq("user_id", user.id)
      .eq("card_id", cardId)
      .eq("variant", variant)
      .maybeSingle();
    if (readError) return fail(loadFailed("the latest quantity", readError));
    outcome = outcomeWithoutWrite(target, row?.quantity);
  }

  // Also after a conflict, so the page shows the latest quantity.
  revalidatePath("/collection");
  revalidatePath("/cards", "layout");
  return { ok: true, data: outcome };
});

/** Hard remove: deletes every user_cards row for this card, all variants. */
export async function removeAllFromCollection(
  game: Game,
  externalId: string,
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: card, error: cardError } = await supabase
    .from("cards")
    .select("id")
    .eq("game", game)
    .eq("external_id", externalId)
    .maybeSingle();
  if (cardError) throw new Error(cardError.message);
  if (!card) return;

  const { error } = await supabase
    .from("user_cards")
    .delete()
    .eq("user_id", user.id)
    .eq("card_id", card.id);
  if (error) throw new Error(error.message);

  revalidatePath("/collection");
  revalidatePath("/cards", "layout");
}
