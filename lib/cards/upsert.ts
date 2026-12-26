// Turns external API card payloads into rows for the `cards` table, and caches a
// card the first time someone saves it.

import {
  getScryfallById,
  scryfallImage,
  type ScryfallCard,
} from "./scryfall";
import { getYgoById, ygoImage, type YgoCard } from "./ygoprodeck";
import { decodeEntities } from "./entities";
import {
  pickMtgFields,
  pickSetName,
  pickYgoLevel,
  pickYgoRace,
} from "./rawFields";
import type { Game } from "./types";
import { fail, type ActionResult } from "@/lib/actionResult";
import { loadFailed, notSaved } from "@/lib/dbError";
import type { Supabase } from "@/lib/supabase/server";

export interface CardRow {
  game: Game;
  external_id: string;
  name: string;
  type: string | null;
  frame_type: string | null;
  description: string | null;
  image_url: string | null;
  mana_cost: string | null;
  attribute: string | null;
  // Derived-from-raw columns, persisted so /collection can sort/filter without
  // fetching the raw blob. Kept in lockstep with the SQL backfill in schema.sql
  // by deriving through the same rawFields helpers.
  set_name: string | null;
  race: string | null;
  level: number | null;
  colors: string[] | null;
  raw: ScryfallCard | YgoCard;
}

export function mtgRow(c: ScryfallCard): CardRow {
  return {
    game: "MTG",
    external_id: c.id,
    name: c.name,
    frame_type: c.frame ?? null,
    image_url: scryfallImage(c),
    attribute: null,
    set_name: pickSetName("MTG", c),
    race: null,
    level: null,
    ...pickMtgFields(c), // type, mana_cost, description, colors
    raw: c,
  };
}

export function ygoRow(c: YgoCard): CardRow {
  return {
    game: "YGO",
    external_id: String(c.id),
    name: decodeEntities(c.name),
    type: c.type ?? null,
    frame_type: c.frameType ?? null,
    description: c.desc ?? null,
    image_url: ygoImage(c),
    mana_cost: null,
    attribute: c.attribute ?? null,
    set_name: pickSetName("YGO", c),
    race: pickYgoRace(c),
    level: pickYgoLevel(c),
    colors: null,
    raw: c,
  };
}

async function fetchCardRow(
  game: Game,
  externalId: string,
): Promise<ActionResult<CardRow>> {
  try {
    if (game === "MTG") {
      const c = await getScryfallById(externalId);
      return c ? { ok: true, data: mtgRow(c) } : fail("MTG card not found");
    }
    const c = await getYgoById(externalId);
    return c ? { ok: true, data: ygoRow(c) } : fail("YGO card not found");
  } catch (e) {
    // The card API failed or timed out.
    return fail(loadFailed("this card's details", e));
  }
}

/**
 * The card's row in `cards`, cached now if it is missing and `mayCreate` is set.
 * Null when it is missing and may not be created. An error means that nothing was
 * saved.
 */
export async function ensureCard(
  supabase: Supabase,
  game: Game,
  externalId: string,
  mayCreate: boolean,
): Promise<ActionResult<{ id: string; type: string | null } | null>> {
  const find = () =>
    supabase
      .from("cards")
      .select("id, type")
      .eq("game", game)
      .eq("external_id", externalId);

  const { data: cached, error } = await find().maybeSingle();
  if (error) return fail(notSaved(error));
  if (cached || !mayCreate) return { ok: true, data: cached };

  const fetched = await fetchCardRow(game, externalId);
  if (!fetched.ok) return fetched;
  // Insert if missing — never update a shared card row (RLS forbids update).
  const { error: insertError } = await supabase
    .from("cards")
    .upsert(fetched.data, {
      onConflict: "game,external_id",
      ignoreDuplicates: true,
    });
  if (insertError) return fail(notSaved(insertError));
  // Read it again for the id: ignoreDuplicates returns nothing when another
  // client inserted the same card between our check and insert.
  const { data: created, error: readError } = await find().single();
  if (readError) return fail(notSaved(readError));
  return { ok: true, data: created };
}
