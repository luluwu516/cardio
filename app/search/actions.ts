"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { defineAction, fail, type ActionResult } from "@/lib/actionResult";
import { fetchCardRow } from "@/lib/cards/upsert";
import type { Game } from "@/lib/cards/types";

/**
 * Apply a relative change to the user's owned quantity of a specific variant
 * (YGO rarity / MTG finish) of (game, externalId). Used by the card-detail
 * variant picker.
 *
 * - delta > 0 fetches and caches the master card row if not yet in `cards`.
 * - delta < 0 is a no-op when nothing of that variant is owned.
 * - resulting quantity ≤ 0 deletes the row entirely.
 */
export const applyDelta = defineAction(async (
  game: Game,
  externalId: string,
  variant: string,
  delta: number,
): Promise<ActionResult> => {
  if (!Number.isFinite(delta) || delta === 0) return { ok: true, data: null };
  if (!variant) return fail("variant is required");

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
  if (cardError) return fail(cardError.message);
  let cardId = existingCard?.id ?? null;

  if (!cardId) {
    if (delta < 0) return { ok: true, data: null }; // nothing to remove
    const fetched = await fetchCardRow(game, externalId);
    if (!fetched.ok) return fetched;
    const row = fetched.data;
    // Insert if missing — never update a shared card row (RLS forbids update).
    const { error } = await supabase
      .from("cards")
      .upsert(row, { onConflict: "game,external_id", ignoreDuplicates: true });
    if (error) return fail(error.message);
    // Re-select the id: ignoreDuplicates returns nothing on the race where
    // another client inserted the same new card between our check and insert.
    const { data: card, error: selError } = await supabase
      .from("cards")
      .select("id")
      .eq("game", game)
      .eq("external_id", externalId)
      .single();
    if (selError) return fail(selError.message);
    cardId = card.id;
  }

  const { data: existing, error: ownedError } = await supabase
    .from("user_cards")
    .select("id, quantity")
    .eq("user_id", user.id)
    .eq("card_id", cardId)
    .eq("variant", variant)
    .maybeSingle();
  if (ownedError) return fail(ownedError.message);

  const newQty = (existing?.quantity ?? 0) + delta;

  // Supabase returns write errors instead of throwing; pass them on so the
  // picker keeps the pending change and shows the failure.
  if (newQty <= 0) {
    if (existing) {
      const { error } = await supabase
        .from("user_cards")
        .delete()
        .eq("id", existing.id);
      if (error) return fail(error.message);
    }
  } else if (existing) {
    const { error } = await supabase
      .from("user_cards")
      .update({ quantity: newQty })
      .eq("id", existing.id);
    if (error) return fail(error.message);
  } else {
    const { error } = await supabase.from("user_cards").insert({
      user_id: user.id,
      card_id: cardId,
      variant,
      quantity: newQty,
    });
    if (error) return fail(error.message);
  }

  revalidatePath("/collection");
  revalidatePath("/cards", "layout");
  return { ok: true, data: null };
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
