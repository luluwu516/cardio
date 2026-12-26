"use server";

import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/supabase/auth";
import { defineAction, fail, type ActionResult } from "@/lib/actionResult";
import { loadFailed, saveFailed } from "@/lib/dbError";
import { ensureCard } from "@/lib/cards/upsert";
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

  const { supabase, user } = await requireUser();

  // No card row means nobody owns it, so only a first copy may create it.
  const plan = planWrite(change);
  const card = await ensureCard(supabase, game, externalId, plan === "insert");
  if (!card.ok) return card;
  if (!card.data) return { ok: true, data: outcomeWithoutWrite(target, undefined) };
  const cardId = card.data.id;

  // Comparing and writing in one query leaves no gap for another device.
  const table = supabase.from("user_cards");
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
